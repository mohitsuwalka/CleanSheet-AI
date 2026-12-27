import { useState } from 'react';
import {
  AlertCircle,
  Grid3X3,
  Info,
  Loader2,
  ScanSearch,
  Table2,
} from 'lucide-react';
import { ExcelReadError, readSelectedRange } from '../services/excelService';
import type {
  ExcelCellValue,
  ExcelHostInfo,
  ExcelRangeData,
  RangeViewMode,
} from '../types/excel';

interface SelectedRangeCardProps {
  hostInfo: ExcelHostInfo;
  onRangeLoaded?: (data: ExcelRangeData | null) => void;
}

const MAX_PREVIEW_ROWS = 100;
const MAX_PREVIEW_COLS = 20;

const VIEW_TABS: { id: RangeViewMode; label: string }[] = [
  { id: 'values', label: 'Values' },
  { id: 'text', label: 'Text' },
  { id: 'formulas', label: 'Formulas' },
  { id: 'numberFormat', label: 'Formats' },
];

function getMatrixForMode(
  data: ExcelRangeData,
  mode: RangeViewMode
): (ExcelCellValue | string)[][] {
  switch (mode) {
    case 'text':
      return data.text;
    case 'formulas':
      return data.formulas;
    case 'numberFormat':
      return data.numberFormat;
    case 'values':
    default:
      return data.values;
  }
}

function formatCellDisplay(value: ExcelCellValue | string | undefined): string {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  return String(value);
}

export function SelectedRangeCard({ hostInfo, onRangeLoaded }: SelectedRangeCardProps) {
  const isExcel = hostInfo.environment === 'excel';
  const [rangeData, setRangeData] = useState<ExcelRangeData | null>(null);
  const [viewMode, setViewMode] = useState<RangeViewMode>('text');
  const [isReading, setIsReading] = useState<boolean>(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const handleReadRange = async () => {
    setIsReading(true);
    setError(null);
    try {
      const data = await readSelectedRange();
      setRangeData(data);
      onRangeLoaded?.(data);
    } catch (err) {
      setRangeData(null);
      onRangeLoaded?.(null);
      if (err instanceof ExcelReadError) {
        setError({ message: err.message, code: err.code });
      } else if (err instanceof Error) {
        setError({ message: err.message });
      } else {
        setError({ message: 'Unable to read the selected range.' });
      }
    } finally {
      setIsReading(false);
    }
  };

  const previewMatrix = rangeData ? getMatrixForMode(rangeData, viewMode) : [];
  const totalRows = previewMatrix.length;
  const totalCols = totalRows > 0 ? previewMatrix[0].length : 0;
  const visibleRows = previewMatrix.slice(0, MAX_PREVIEW_ROWS);
  const isRowTruncated = totalRows > MAX_PREVIEW_ROWS;
  const isColTruncated = totalCols > MAX_PREVIEW_COLS;

  return (
    <section
      aria-label="Selected range reader"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Table2 className="h-4 w-4 shrink-0 text-navy-muted" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-navy-muted">
            Selected Range
          </h2>
        </div>
        <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-navy-subtle">
          Read-only
        </span>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-navy-muted">
        Select cells in your worksheet and read their values, displayed text, formulas, and number
        formats without modifying the sheet.
      </p>

      <div className="mt-3">
        <button
          type="button"
          onClick={() => void handleReadRange()}
          disabled={isReading || !isExcel}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
        >
          {isReading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Reading Range...
            </>
          ) : (
            <>
              <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
              Read Selected Range
            </>
          )}
        </button>
      </div>

      {!isExcel && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
          <p>
            Microsoft Excel is required to read worksheet data. Open CleanSheet AI inside Excel
            Desktop or Excel on the web to use <strong>Read Selected Range</strong>.
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-900"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium">Could not read selected range</p>
            <p className="mt-0.5 text-[11px] text-red-800">{error.message}</p>
            {error.code && (
              <p className="mt-1 font-mono text-[10px] text-red-700">Code: {error.code}</p>
            )}
          </div>
        </div>
      )}

      {rangeData && !error && (
        <div className="mt-3 border-t border-surface-border pt-3">
          <dl className="grid grid-cols-2 gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px]">
            <div className="col-span-2 min-w-0">
              <dt className="text-navy-subtle">Address</dt>
              <dd className="truncate font-mono text-xs font-semibold text-navy" title={rangeData.address}>
                {rangeData.address}
              </dd>
            </div>
            <div>
              <dt className="text-navy-subtle">Dimensions</dt>
              <dd className="font-medium text-navy">
                {rangeData.rowCount} {rangeData.rowCount === 1 ? 'row' : 'rows'} &times;{' '}
                {rangeData.columnCount} {rangeData.columnCount === 1 ? 'col' : 'cols'}
              </dd>
            </div>
            <div>
              <dt className="text-navy-subtle">Non-empty cells</dt>
              <dd className="font-medium text-navy">
                {rangeData.nonEmptyCellCount} / {rangeData.rowCount * rangeData.columnCount}
              </dd>
            </div>
          </dl>

          {rangeData.isEmpty ? (
            <div className="mt-3 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-xs text-navy-muted">
              <Grid3X3 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
              <div>
                <p className="font-medium text-navy">Selected range is empty</p>
                <p className="mt-0.5 text-[11px] text-navy-subtle">
                  No values were found in <span className="font-mono">{rangeData.address}</span>.
                  Select cells containing data and click <strong>Read Selected Range</strong> again.
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-3">
              <div
                role="tablist"
                aria-label="Range property view"
                className="flex flex-wrap gap-1 rounded-md border border-surface-border bg-surface-subtle p-1"
              >
                {VIEW_TABS.map((tab) => {
                  const active = viewMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setViewMode(tab.id)}
                      className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-surface text-navy shadow-sm'
                          : 'text-navy-muted hover:text-navy'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 max-h-72 overflow-auto rounded-md border border-surface-border">
                <table className="min-w-full border-collapse text-left text-[11px]">
                  <thead className="sticky top-0 z-10 bg-surface-subtle text-navy-subtle">
                    <tr>
                      <th className="sticky left-0 z-20 border-b border-r border-surface-border bg-surface-subtle px-2 py-1.5 text-center font-medium">
                        #
                      </th>
                      {Array.from(
                        { length: Math.min(totalCols, MAX_PREVIEW_COLS) },
                        (_, colIdx) => (
                          <th
                            key={colIdx}
                            className="whitespace-nowrap border-b border-r border-surface-border px-2.5 py-1.5 font-medium last:border-r-0"
                          >
                            Col {colIdx + 1}
                          </th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border bg-surface">
                    {visibleRows.map((row, rowIdx) => (
                      <tr key={rowIdx} className="hover:bg-surface-muted">
                        <th className="sticky left-0 border-r border-surface-border bg-surface-muted px-2 py-1.5 text-center font-normal text-navy-subtle">
                          {rowIdx + 1}
                        </th>
                        {row.slice(0, MAX_PREVIEW_COLS).map((cell, colIdx) => {
                          const display = formatCellDisplay(cell);
                          const isEmptyCell = display === '';
                          return (
                            <td
                              key={colIdx}
                              title={display || 'Empty cell'}
                              className={`max-w-[160px] truncate whitespace-nowrap border-r border-surface-border px-2.5 py-1.5 last:border-r-0 ${
                                isEmptyCell
                                  ? 'italic text-slate-400'
                                  : viewMode === 'formulas' || viewMode === 'numberFormat'
                                    ? 'font-mono text-navy-soft'
                                    : 'text-navy'
                              }`}
                            >
                              {isEmptyCell ? '—' : display}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(isRowTruncated || isColTruncated) && (
                <p className="mt-1.5 text-[10px] text-navy-subtle">
                  Preview capped at {MAX_PREVIEW_ROWS} rows &times; {MAX_PREVIEW_COLS} columns. Full
                  range read: {rangeData.rowCount} rows &times; {rangeData.columnCount} columns.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
