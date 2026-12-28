import type { ParsedWorkbookResponse } from '../types/api';
import type { ExcelCellValue } from '../types/excel';

export const SAMPLE_FILE_NAME = 'sample_customers_fictional.csv';
export const SAMPLE_SHEET_NAME = 'Sample Customers';

/**
 * Fictional customer dataset (1 header row + 17 data rows, 6 columns)
 * designed to showcase CleanSheet AI's deterministic data-quality checks
 * and manual cleaning tools. Contains zero real personal information.
 *
 * Intentional issues included:
 * - Exact duplicate rows (C-102, C-108)
 * - Missing / blank values (Email, Status, City)
 * - Invalid email addresses ("neha.kapoor@", "rohan-no-at", "vikram.patel@example")
 * - Leading and trailing whitespace ("  Aarav Mehta  ", "  Pune ", " Jaipur ")
 * - Inconsistent capitalization ("PRIYA SHARMA", "rohan verma", "jaipur", "ACTIVE", "active")
 * - Numeric values stored as text ("12", "7", "4", "15") alongside numbers
 */
const SAMPLE_ROWS: ExcelCellValue[][] = [
  ['Customer ID', 'Full Name', 'Email', 'City', 'Orders', 'Status'],
  ['C-101', '  Aarav Mehta  ', 'aarav.mehta@example.com', 'Jaipur', 5, 'Active'],
  ['C-102', 'PRIYA SHARMA', 'priya.sharma@example.com', 'jaipur', '12', 'active'],
  ['C-103', 'rohan verma', 'rohan-no-at', '  Pune ', 3, 'ACTIVE'],
  ['C-104', 'Neha Kapoor', 'neha.kapoor@', 'Mumbai', 9, 'Active'],
  ['C-105', 'Kabir Singh', 'kabir.singh@example.com', 'Delhi', '7', ''],
  ['C-106', 'Ananya Rao', '', 'Bengaluru', 4, 'Inactive'],
  ['C-102', 'PRIYA SHARMA', 'priya.sharma@example.com', 'jaipur', '12', 'active'],
  ['C-107', '  Vikram Patel', 'vikram.patel@example', 'JAIPUR', 6, 'Active'],
  ['C-108', 'Meera Joshi', 'meera.joshi@example.com', 'Chennai', 11, 'active'],
  ['C-109', 'Siddharth Nair', 'siddharth.nair@example.com', 'Kochi', '4', 'Active'],
  ['C-110', 'DIVYA GUPTA', 'divya.gupta@example.com', ' Jaipur ', 8, 'ACTIVE'],
  ['C-111', 'Arjun Malhotra', 'arjun.malhotra@example.com', '', 2, 'Inactive'],
  ['C-108', 'Meera Joshi', 'meera.joshi@example.com', 'Chennai', 11, 'active'],
  ['C-112', 'tanya desai', 'tanya.desai@example.com', 'Ahmedabad', '15', 'Active'],
  ['C-113', 'Karan Bhatia', 'karan.bhatia@example.com', 'mumbai', 1, 'Pending'],
  ['C-114', 'Sneha Kulkarni  ', 'sneha.kulkarni@example.com', 'Pune', 10, ''],
  ['C-115', 'Devika Iyer', 'devika.iyer@example.com', 'delhi', 7, 'active'],
];

function escapeCsvCell(value: ExcelCellValue): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvText(rows: ExcelCellValue[][]): string {
  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

export function buildSampleWorkbook(): { workbook: ParsedWorkbookResponse; file: File } {
  const rowCount = SAMPLE_ROWS.length;
  const columnCount = SAMPLE_ROWS[0].length;
  const values: ExcelCellValue[][] = SAMPLE_ROWS.map((row) => [...row]);
  const text: string[][] = SAMPLE_ROWS.map((row) => row.map((cell) => String(cell)));
  const formulas: ExcelCellValue[][] = SAMPLE_ROWS.map((row) => [...row]);
  const numberFormat: string[][] = SAMPLE_ROWS.map((row) =>
    row.map((cell) => (typeof cell === 'number' ? '0' : '@'))
  );

  let nonEmptyCellCount = 0;
  for (const row of values) {
    for (const cell of row) {
      if (cell !== '' && cell !== null && cell !== undefined) {
        nonEmptyCellCount += 1;
      }
    }
  }

  const workbook: ParsedWorkbookResponse = {
    file_name: SAMPLE_FILE_NAME,
    file_type: 'csv',
    sheet_names: [SAMPLE_SHEET_NAME],
    sheets: [
      {
        name: SAMPLE_SHEET_NAME,
        address: `A1:F${rowCount}`,
        row_count: rowCount,
        column_count: columnCount,
        values,
        text,
        formulas,
        number_format: numberFormat,
        non_empty_cell_count: nonEmptyCellCount,
        is_empty: false,
        contains_formulas: false,
        formula_cell_count: 0,
      },
    ],
  };

  const csvContent = buildCsvText(values);
  const file = new File([csvContent], SAMPLE_FILE_NAME, { type: 'text/csv;charset=utf-8' });

  return { workbook, file };
}
