import type {
  CreatedWorksheetResult,
  ExcelCellValue,
  ExcelHostInfo,
  ExcelRangeData,
} from '../types/excel';

export class ExcelReadError extends Error {
  public readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ExcelReadError';
    this.code = code;
  }
}

export function isExcelHost(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Office !== 'undefined' &&
    Boolean(Office.context) &&
    Office.context.host === Office.HostType.Excel &&
    typeof Excel !== 'undefined' &&
    typeof Excel.run === 'function'
  );
}

/**
 * Detects whether the task pane is currently running inside Microsoft Excel
 * or opened standalone in a standard web browser.
 */
export function getExcelHostInfo(): ExcelHostInfo {
  if (
    typeof window !== 'undefined' &&
    typeof Office !== 'undefined' &&
    Office.context &&
    Office.context.host === Office.HostType.Excel
  ) {
    return {
      environment: 'excel',
      hostName: 'Microsoft Excel',
      platform: Office.context.platform ? String(Office.context.platform) : null,
      officeReady: true,
      note: 'Office.js detected Excel host. Read Selected Range is available (read-only; awaiting verification inside Excel).',
    };
  }

  return {
    environment: 'browser',
    hostName: 'Standalone Browser',
    platform: null,
    officeReady: false,
    note: 'Running outside Excel. No worksheet data is loaded or mocked.',
  };
}

function toCellValue(value: unknown): ExcelCellValue {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value === null || value === undefined) {
    return '';
  }
  return String(value);
}

function normalizeValueMatrix(matrix: unknown[][]): ExcelCellValue[][] {
  return matrix.map((row) => row.map(toCellValue));
}

function normalizeStringMatrix(matrix: unknown[][]): string[][] {
  return matrix.map((row) =>
    row.map((cell) => {
      if (cell === null || cell === undefined) {
        return '';
      }
      return String(cell);
    })
  );
}

function countNonEmptyCells(values: ExcelCellValue[][], text: string[][]): number {
  let count = 0;
  for (let r = 0; r < values.length; r += 1) {
    const valueRow = values[r];
    const textRow = text[r] ?? [];
    for (let c = 0; c < valueRow.length; c += 1) {
      const val = valueRow[c];
      const txt = textRow[c] ?? '';
      if (val !== '' || txt.trim() !== '') {
        count += 1;
      }
    }
  }
  return count;
}

function formatOfficeError(error: unknown): ExcelReadError {
  if (error instanceof ExcelReadError) {
    return error;
  }

  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown };
    const code = typeof candidate.code === 'string' ? candidate.code : undefined;
    const message =
      typeof candidate.message === 'string' && candidate.message.trim()
        ? candidate.message
        : 'Unable to read the selected Excel range.';

    return new ExcelReadError(message, code);
  }

  return new ExcelReadError('An unexpected error occurred while reading the selected range.');
}

/**
 * Reads the currently selected range in Microsoft Excel (strictly read-only).
 * Does not modify, write, or delete any worksheet cells.
 */
export async function readSelectedRange(): Promise<ExcelRangeData> {
  if (!isExcelHost()) {
    throw new ExcelReadError(
      'Microsoft Excel is required to read worksheet data. Open CleanSheet AI inside Excel to use this feature.',
      'HostNotExcel'
    );
  }

  try {
    return await Excel.run(async (context) => {
      const range = context.workbook.getSelectedRange();
      const worksheet = range.worksheet;

      range.load([
        'address',
        'values',
        'text',
        'formulas',
        'numberFormat',
        'rowCount',
        'columnCount',
      ]);
      worksheet.load('name');

      await context.sync();

      const values = normalizeValueMatrix(range.values as unknown[][]);
      const text = normalizeStringMatrix(range.text as unknown[][]);
      const formulas = normalizeValueMatrix(range.formulas as unknown[][]);
      const numberFormat = normalizeStringMatrix(range.numberFormat as unknown[][]);
      const nonEmptyCellCount = countNonEmptyCells(values, text);

      return {
        sheetName: worksheet.name,
        address: range.address,
        rowCount: range.rowCount,
        columnCount: range.columnCount,
        values,
        text,
        formulas,
        numberFormat,
        nonEmptyCellCount,
        isEmpty: nonEmptyCellCount === 0,
      };
    });
  } catch (error) {
    throw formatOfficeError(error);
  }
}

const EXCEL_SHEET_NAME_MAX_LEN = 31;

function buildUniqueSheetName(existingNames: string[], preferredName: string): string {
  const existingLower = new Set(existingNames.map((n) => n.toLowerCase()));
  const base = preferredName.trim().slice(0, EXCEL_SHEET_NAME_MAX_LEN) || 'Cleaned Data';

  if (!existingLower.has(base.toLowerCase())) {
    return base;
  }

  let suffix = 2;
  while (suffix < 1000) {
    const suffixText = ` ${suffix}`;
    const trimmedBase = base.slice(0, EXCEL_SHEET_NAME_MAX_LEN - suffixText.length);
    const candidate = `${trimmedBase}${suffixText}`;
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
    suffix += 1;
  }

  return `Cleaned ${Date.now().toString().slice(-6)}`;
}

/**
 * Creates a NEW worksheet and writes approved cleaned values into it.
 * Never modifies, overwrites, or deletes the original worksheet or any existing sheet.
 */
export async function createCleanedWorksheet(
  values: ExcelCellValue[][],
  preferredName = 'Cleaned Data'
): Promise<CreatedWorksheetResult> {
  if (!isExcelHost()) {
    throw new ExcelReadError(
      'Microsoft Excel is required to create a cleaned worksheet.',
      'HostNotExcel'
    );
  }

  if (values.length === 0 || values[0].length === 0) {
    throw new ExcelReadError('Cleaned dataset is empty; nothing to write.', 'EmptyDataset');
  }

  const rowCount = values.length;
  const columnCount = values[0].length;

  try {
    return await Excel.run(async (context) => {
      const worksheets = context.workbook.worksheets;
      worksheets.load('items/name');
      await context.sync();

      const existingNames = worksheets.items.map((sheet) => sheet.name);
      const uniqueName = buildUniqueSheetName(existingNames, preferredName);

      const newSheet = worksheets.add(uniqueName);
      const targetRange = newSheet.getRangeByIndexes(0, 0, rowCount, columnCount);
      targetRange.values = values;

      try {
        targetRange.format.autofitColumns();
      } catch {
        // Autofit is optional; ignore if host does not support it.
      }

      newSheet.activate();
      await context.sync();

      return {
        sheetName: uniqueName,
        rowCount,
        columnCount,
      };
    });
  } catch (error) {
    throw formatOfficeError(error);
  }
}
