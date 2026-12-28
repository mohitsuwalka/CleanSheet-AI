import { useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  FileSpreadsheet,
  Grid3X3,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { buildSampleWorkbook } from '../data/sampleDataset';
import { parseUploadedFile } from '../services/apiClient';
import type { ParsedSheetData, ParsedWorkbookResponse } from '../types/api';
import type { ExcelRangeData } from '../types/excel';

interface FileUploadCardProps {
  workbook: ParsedWorkbookResponse | null;
  selectedSheetName: string;
  isSampleData: boolean;
  onWorkbookChanged: (
    workbook: ParsedWorkbookResponse | null,
    selectedSheetName: string,
    isSample: boolean,
    file: File | null,
    rangeData: ExcelRangeData | null
  ) => void;
  onSheetSelected: (sheetName: string, rangeData: ExcelRangeData | null) => void;
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_PREVIEW_ROWS = 40;
const MAX_PREVIEW_COLS = 15;

function toExcelRangeData(sheet: ParsedSheetData): ExcelRangeData {
  return {
    sheetName: sheet.name,
    address: sheet.address,
    rowCount: sheet.row_count,
    columnCount: sheet.column_count,
    values: sheet.values,
    text: sheet.text,
    formulas: sheet.formulas,
    numberFormat: sheet.number_format,
    nonEmptyCellCount: sheet.non_empty_cell_count,
    isEmpty: sheet.is_empty,
  };
}

export function FileUploadCard({
  workbook,
  selectedSheetName,
  isSampleData,
  onWorkbookChanged,
  onSheetSelected,
}: FileUploadCardProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSheet =
    workbook?.sheets.find((sheet) => sheet.name === selectedSheetName) ?? null;

  const resetNativeInput = () => {
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const processFile = async (file: File) => {
    setError(null);

    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.csv')) {
      setError('Only .xlsx and .csv files are supported (macro-enabled .xlsm is rejected).');
      return;
    }
    if (file.size === 0) {
      setError('The selected file is empty.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('File exceeds the 10 MB maximum upload size.');
      return;
    }

    setIsUploading(true);
    try {
      const parsed = await parseUploadedFile(file);
      const firstSheet = parsed.sheets[0] ?? null;
      onWorkbookChanged(
        parsed,
        firstSheet?.name ?? '',
        false,
        file,
        firstSheet ? toExcelRangeData(firstSheet) : null
      );
      resetNativeInput();
    } catch (err) {
      onWorkbookChanged(null, '', false, null, null);
      resetNativeInput();
      setError(err instanceof Error ? err.message : 'Unable to parse the uploaded file.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleLoadSample = () => {
    setError(null);
    resetNativeInput();
    const { workbook: sampleWorkbook, file: sampleFile } = buildSampleWorkbook();
    const firstSheet = sampleWorkbook.sheets[0];
    onWorkbookChanged(
      sampleWorkbook,
      firstSheet.name,
      true,
      sampleFile,
      toExcelRangeData(firstSheet)
    );
  };

  const handleSheetChange = (sheetName: string) => {
    const next = workbook?.sheets.find((sheet) => sheet.name === sheetName) ?? null;
    onSheetSelected(sheetName, next ? toExcelRangeData(next) : null);
  };

  const handleClearFile = () => {
    setError(null);
    resetNativeInput();
    onWorkbookChanged(null, '', false, null, null);
  };

  const previewRows = selectedSheet ? selectedSheet.values.slice(0, MAX_PREVIEW_ROWS) : [];
  const totalCols = selectedSheet?.column_count ?? 0;
  const visibleCols = Math.min(totalCols, MAX_PREVIEW_COLS);

  return (
    <section
      aria-label="Upload Excel or CSV file"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileSpreadsheet className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-navy-muted">
            Upload Workbook
          </h2>
        </div>
        <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
          .xlsx / .csv
        </span>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-navy-muted">
        Clean Excel or CSV files directly in your browser without installing the Excel add-in. Max
        10 MB; macros are never executed.
      </p>

      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void processFile(file);
          }
        }}
      />

      {!workbook && (
        <div className="mt-3 space-y-2.5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) {
                void processFile(file);
              }
            }}
            onClick={() => !isUploading && inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-4 py-5 text-center transition-colors ${
              isDragging
                ? 'border-brand bg-brand-soft'
                : 'border-surface-border bg-surface-muted hover:border-brand-border hover:bg-brand-soft/40'
            }`}
          >
            {isUploading ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin text-brand" aria-hidden="true" />
                <p className="mt-2 text-xs font-medium text-navy">Parsing workbook...</p>
              </>
            ) : (
              <>
                <Upload className="h-5 w-5 text-navy-muted" aria-hidden="true" />
                <p className="mt-2 text-xs font-semibold text-navy">
                  Click to upload or drag &amp; drop
                </p>
                <p className="mt-0.5 text-[11px] text-navy-subtle">
                  Excel (.xlsx) or UTF-8 CSV (.csv), up to 10 MB
                </p>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleLoadSample}
            disabled={isUploading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-surface-border bg-surface px-3 py-2 text-xs font-medium text-navy transition-colors hover:border-brand-border hover:bg-brand-soft hover:text-brand disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Sparkles className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            Try Sample Dataset
          </button>
          <p className="text-center text-[10px] text-navy-subtle">
            Loads a fictional 17-row customer sheet to explore profiling and cleaning safely.
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-900"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
          <p>{error}</p>
        </div>
      )}

      {workbook && selectedSheet && (
        <div className="mt-3 space-y-2.5 border-t border-surface-border pt-3">
          <div className="flex items-center justify-between gap-2 rounded-md border border-surface-border bg-surface-muted px-2.5 py-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="truncate text-xs font-semibold text-navy" title={workbook.file_name}>
                  {workbook.file_name}
                </p>
                {isSampleData && (
                  <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                    Fictional sample data
                  </span>
                )}
              </div>
              <p className="text-[10px] uppercase text-navy-subtle">
                {workbook.file_type} &middot; {workbook.sheet_names.length}{' '}
                {workbook.sheet_names.length === 1 ? 'sheet' : 'sheets'}
              </p>
            </div>
            {isSampleData ? (
              <button
                type="button"
                onClick={handleClearFile}
                aria-label="Reset sample dataset"
                className="inline-flex shrink-0 items-center gap-1 rounded border border-surface-border bg-surface px-2 py-1 text-[11px] font-medium text-navy-muted transition-colors hover:border-brand-border hover:text-navy"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset Sample
              </button>
            ) : (
              <button
                type="button"
                onClick={handleClearFile}
                aria-label="Remove uploaded file"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-surface-border bg-surface text-navy-muted hover:text-navy"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {workbook.sheet_names.length > 1 && (
            <div>
              <label htmlFor="upload-sheet-select" className="block text-[11px] font-semibold text-navy">
                Worksheet
              </label>
              <select
                id="upload-sheet-select"
                value={selectedSheetName}
                onChange={(e) => handleSheetChange(e.target.value)}
                className="mt-1 w-full rounded-md border border-surface-border bg-surface px-2.5 py-1.5 text-xs text-navy focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
              >
                {workbook.sheet_names.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <dl className="grid grid-cols-3 gap-1.5 text-[11px]">
            <div className="rounded-md border border-surface-border bg-surface-muted p-2">
              <dt className="text-[10px] text-navy-subtle">Rows</dt>
              <dd className="font-semibold text-navy">{selectedSheet.row_count}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface-muted p-2">
              <dt className="text-[10px] text-navy-subtle">Columns</dt>
              <dd className="font-semibold text-navy">{selectedSheet.column_count}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface-muted p-2">
              <dt className="text-[10px] text-navy-subtle">Non-empty</dt>
              <dd className="font-semibold text-navy">{selectedSheet.non_empty_cell_count}</dd>
            </div>
          </dl>

          {selectedSheet.contains_formulas && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
              <p>
                Contains {selectedSheet.formula_cell_count} formula{' '}
                {selectedSheet.formula_cell_count === 1 ? 'cell' : 'cells'}. Exported cleaned
                sheets write calculated values, not live formulas.
              </p>
            </div>
          )}

          {selectedSheet.is_empty ? (
            <div className="flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-xs text-navy-muted">
              <Grid3X3 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
              <p className="text-[11px]">
                Worksheet <strong>{selectedSheet.name}</strong> is empty. Choose another worksheet
                or upload a file containing data.
              </p>
            </div>
          ) : (
            <div>
              <div className="max-h-56 overflow-auto rounded-md border border-surface-border">
                <table className="min-w-full border-collapse text-left text-[11px]">
                  <thead className="sticky top-0 z-10 bg-surface-subtle text-navy-subtle">
                    <tr>
                      <th className="sticky left-0 z-20 border-b border-r border-surface-border bg-surface-subtle px-2 py-1 text-center font-medium">
                        #
                      </th>
                      {Array.from({ length: visibleCols }, (_, c) => (
                        <th
                          key={c}
                          className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1 font-medium last:border-r-0"
                        >
                          Col {c + 1}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border bg-surface">
                    {previewRows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-surface-muted">
                        <th className="sticky left-0 border-r border-surface-border bg-surface-muted px-2 py-1 text-center font-normal text-navy-subtle">
                          {rIdx + 1}
                        </th>
                        {row.slice(0, visibleCols).map((cell, cIdx) => {
                          const display =
                            cell === null || cell === undefined || cell === ''
                              ? ''
                              : String(cell);
                          return (
                            <td
                              key={cIdx}
                              title={display || 'Empty cell'}
                              className={`max-w-[140px] truncate whitespace-nowrap border-r border-surface-border px-2 py-1 last:border-r-0 ${
                                display === '' ? 'italic text-slate-400' : 'text-navy'
                              }`}
                            >
                              {display === '' ? '—' : display}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {(selectedSheet.row_count > MAX_PREVIEW_ROWS || totalCols > MAX_PREVIEW_COLS) && (
                <p className="mt-1 text-[10px] text-navy-subtle">
                  Preview capped at {MAX_PREVIEW_ROWS} rows &times; {MAX_PREVIEW_COLS} columns. Full
                  sheet ({selectedSheet.row_count} &times; {totalCols}) will be analyzed and cleaned.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
