export type HostEnvironment = 'excel' | 'browser';

export interface ExcelHostInfo {
  environment: HostEnvironment;
  hostName: string;
  platform: string | null;
  officeReady: boolean;
  note: string;
}

export type ExcelCellValue = string | number | boolean;

export type RangeViewMode = 'values' | 'text' | 'formulas' | 'numberFormat';

export interface ExcelRangeData {
  sheetName: string;
  address: string;
  rowCount: number;
  columnCount: number;
  values: ExcelCellValue[][];
  text: string[][];
  formulas: ExcelCellValue[][];
  numberFormat: string[][];
  nonEmptyCellCount: number;
  isEmpty: boolean;
}

export interface CreatedWorksheetResult {
  sheetName: string;
  rowCount: number;
  columnCount: number;
}
