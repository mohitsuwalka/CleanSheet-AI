import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  Info,
  Loader2,
  Wrench,
} from 'lucide-react';
import {
  exportCleanedWorkbook,
  previewCleaning,
  triggerBlobDownload,
} from '../services/apiClient';
import { createCleanedWorksheet, ExcelReadError } from '../services/excelService';
import type {
  CleanPreviewResponse,
  ManualCleanOperationType,
} from '../types/api';
import type {
  CreatedWorksheetResult,
  ExcelCellValue,
  ExcelHostInfo,
  ExcelRangeData,
} from '../types/excel';

interface ManualCleaningCardProps {
  hostInfo: ExcelHostInfo;
  rangeData: ExcelRangeData | null;
  sourceFile?: File | null;
  datasetKey?: number;
}

type PreviewTab = 'changes' | 'before' | 'after';
type CaseMode = 'upper' | 'lower' | 'title';
type MatchMode = 'exact' | 'contains';

const MAX_TABLE_ROWS = 60;
const MAX_TABLE_COLS = 15;

const OPERATIONS: { id: ManualCleanOperationType; label: string; hint: string }[] = [
  {
    id: 'trim_whitespace',
    label: 'Trim Spaces',
    hint: 'Removes leading and trailing spaces on text values only; preserves internal spaces.',
  },
  {
    id: 'remove_duplicates',
    label: 'Remove Duplicates',
    hint: 'Removes duplicate rows across all columns while keeping the first occurrence and headers.',
  },
  {
    id: 'find_replace',
    label: 'Find and Replace',
    hint: 'Replaces matching text using exact or contains matching.',
  },
  {
    id: 'change_case',
    label: 'Standardize Text',
    hint: 'Converts text values to UPPERCASE, lowercase, or Title Case.',
  },
  {
    id: 'fill_missing',
    label: 'Handle Missing Values',
    hint: 'Fills blank or whitespace-only cells with an explicit value you choose.',
  },
];

function formatCell(value: ExcelCellValue | undefined): string {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  return String(value);
}

function DataGridPreview({
  values,
  highlightRemoved,
}: {
  values: ExcelCellValue[][];
  highlightRemoved?: Set<number>;
}) {
  const visibleRows = values.slice(0, MAX_TABLE_ROWS);
  const totalCols = values[0]?.length ?? 0;
  const visibleCols = Math.min(totalCols, MAX_TABLE_COLS);

  return (
    <div>
      <div className="max-h-60 overflow-auto rounded-md border border-surface-border">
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
            {visibleRows.map((row, rIdx) => {
              const isRemoved = highlightRemoved?.has(rIdx) ?? false;
              return (
                <tr key={rIdx} className={isRemoved ? 'bg-red-50/70' : 'hover:bg-surface-muted'}>
                  <th className="sticky left-0 border-r border-surface-border bg-surface-muted px-2 py-1 text-center font-normal text-navy-subtle">
                    {rIdx + 1}
                  </th>
                  {row.slice(0, visibleCols).map((cell, cIdx) => {
                    const text = formatCell(cell);
                    return (
                      <td
                        key={cIdx}
                        title={text || 'Empty cell'}
                        className={`max-w-[140px] truncate whitespace-nowrap border-r border-surface-border px-2 py-1 last:border-r-0 ${
                          text === '' ? 'italic text-slate-400' : 'text-navy'
                        }`}
                      >
                        {text === '' ? '—' : text}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(values.length > MAX_TABLE_ROWS || totalCols > MAX_TABLE_COLS) && (
        <p className="mt-1 text-[10px] text-navy-subtle">
          Preview capped at {MAX_TABLE_ROWS} rows &times; {MAX_TABLE_COLS} columns. Full dataset ({values.length} &times; {totalCols}) will be written.
        </p>
      )}
    </div>
  );
}

export function ManualCleaningCard({
  hostInfo,
  rangeData,
  sourceFile = null,
  datasetKey,
}: ManualCleaningCardProps) {
  const isExcel = hostInfo.environment === 'excel';
  const canExportFile = !isExcel && Boolean(sourceFile);
  const [operation, setOperation] = useState<ManualCleanOperationType>('trim_whitespace');
  const [selectedCols, setSelectedCols] = useState<number[]>([]);

  // Operation-specific options
  const [searchValue, setSearchValue] = useState<string>('');
  const [replacementValue, setReplacementValue] = useState<string>('');
  const [matchMode, setMatchMode] = useState<MatchMode>('exact');
  const [caseSensitive, setCaseSensitive] = useState<boolean>(false);
  const [caseMode, setCaseMode] = useState<CaseMode>('title');
  const [fillValue, setFillValue] = useState<string>('');

  // Preview & approval state
  const [preview, setPreview] = useState<CleanPreviewResponse | null>(null);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('changes');
  const [approved, setApproved] = useState<boolean>(false);
  const [formulaAcknowledged, setFormulaAcknowledged] = useState<boolean>(false);

  // Request & write state
  const [isPreviewing, setIsPreviewing] = useState<boolean>(false);
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<CreatedWorksheetResult | null>(null);
  const [downloadedFilename, setDownloadedFilename] = useState<string | null>(null);

  // Synchronous dataset/operation refs + request tracking to eliminate async race windows.
  const latestContextRef = useRef<{
    rangeData: ExcelRangeData | null;
    datasetKey?: number;
    operation: ManualCleanOperationType;
  }>({ rangeData, datasetKey, operation });
  latestContextRef.current = { rangeData, datasetKey, operation };

  const previewRequestIdRef = useRef<number>(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const applyRequestIdRef = useRef<number>(0);

  const cancelPendingRequests = () => {
    previewRequestIdRef.current += 1;
    applyRequestIdRef.current += 1;
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
  };

  // Reset preview & approval and invalidate in-flight requests whenever dataset identity or operation changes.
  useEffect(() => {
    cancelPendingRequests();
    setPreview(null);
    setApproved(false);
    setFormulaAcknowledged(false);
    setIsPreviewing(false);
    setIsApplying(false);
    setError(null);
    setCreatedResult(null);
    setDownloadedFilename(null);
  }, [rangeData, datasetKey, operation]);

  // Reset column selection whenever the underlying dataset changes
  useEffect(() => {
    setSelectedCols([]);
  }, [rangeData, datasetKey]);

  // Cancel any in-flight preview request on unmount
  useEffect(() => {
    return () => {
      cancelPendingRequests();
    };
  }, []);

  const totalCols = rangeData?.columnCount ?? 0;
  const colLabels = Array.from({ length: totalCols }, (_, idx) => {
    const headerVal = rangeData?.values[0]?.[idx];
    if (typeof headerVal === 'string' && headerVal.trim() !== '') {
      return headerVal.trim();
    }
    return `Col ${idx + 1}`;
  });

  const supportsColumnSelection = operation !== 'remove_duplicates';
  const activeOpMeta = OPERATIONS.find((item) => item.id === operation) ?? OPERATIONS[0];

  const toggleColumn = (idx: number) => {
    setSelectedCols((prev) =>
      prev.includes(idx) ? prev.filter((item) => item !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
    setPreview(null);
    setApproved(false);
  };

  const handlePreview = async () => {
    if (!rangeData || rangeData.isEmpty) {
      return;
    }

    previewRequestIdRef.current += 1;
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    const requestId = previewRequestIdRef.current;
    const requestRange = rangeData;
    const requestDatasetKey = datasetKey;
    const requestOperation = operation;
    const controller = new AbortController();
    previewAbortRef.current = controller;

    const isCurrentPreview = () =>
      previewRequestIdRef.current === requestId &&
      latestContextRef.current.rangeData === requestRange &&
      latestContextRef.current.datasetKey === requestDatasetKey &&
      latestContextRef.current.operation === requestOperation;

    setIsPreviewing(true);
    setError(null);
    setCreatedResult(null);
    setApproved(false);
    setFormulaAcknowledged(false);

    const params: Record<string, string | number | boolean | null> = {};
    if (requestOperation === 'find_replace') {
      params.search_value = searchValue;
      params.replacement_value = replacementValue;
      params.match_mode = matchMode;
      params.case_sensitive = caseSensitive;
    } else if (requestOperation === 'change_case') {
      params.case_mode = caseMode;
    } else if (requestOperation === 'fill_missing') {
      params.fill_value = fillValue;
    }

    try {
      const result = await previewCleaning(
        {
          sheet_name: requestRange.sheetName,
          source_address: requestRange.address,
          values: requestRange.values,
          formulas: requestRange.formulas,
          operation: requestOperation,
          column_indices:
            supportsColumnSelection && selectedCols.length > 0 ? selectedCols : null,
          params,
        },
        { signal: controller.signal }
      );
      if (!isCurrentPreview()) {
        return;
      }
      setPreview(result);
      setPreviewTab(
        result.changes.length > 0 ? 'changes' : result.removed_row_count > 0 ? 'after' : 'changes'
      );
    } catch (err) {
      if (!isCurrentPreview() || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setPreview(null);
      setError(err instanceof Error ? err.message : 'Unable to generate cleaning preview.');
    } finally {
      if (isCurrentPreview()) {
        previewAbortRef.current = null;
        setIsPreviewing(false);
      }
    }
  };

  const canCreateWorksheet = Boolean(
    (isExcel || canExportFile) &&
      preview &&
      approved &&
      (!preview.contains_formulas || formulaAcknowledged) &&
      !isApplying &&
      (preview.changed_cell_count > 0 || preview.removed_row_count > 0)
  );

  const handleCreateWorksheet = async () => {
    if (!preview || !canCreateWorksheet) {
      return;
    }

    applyRequestIdRef.current += 1;
    const requestId = applyRequestIdRef.current;
    const requestRange = rangeData;
    const requestDatasetKey = datasetKey;
    const requestOperation = operation;
    const isCurrentApply = () =>
      applyRequestIdRef.current === requestId &&
      latestContextRef.current.rangeData === requestRange &&
      latestContextRef.current.datasetKey === requestDatasetKey &&
      latestContextRef.current.operation === requestOperation;

    setIsApplying(true);
    setError(null);
    setCreatedResult(null);
    setDownloadedFilename(null);
    try {
      if (isExcel) {
        const result = await createCleanedWorksheet(preview.cleaned_values, 'Cleaned Data');
        if (!isCurrentApply()) {
          return;
        }
        setCreatedResult(result);
      } else if (sourceFile) {
        const { blob, downloadName } = await exportCleanedWorkbook({
          cleanedValues: preview.cleaned_values,
          originalFilename: sourceFile.name,
          sheetName: 'Cleaned Data',
          originalFile: sourceFile,
        });
        if (!isCurrentApply()) {
          return;
        }
        triggerBlobDownload(blob, downloadName);
        setDownloadedFilename(downloadName);
      }
      setApproved(false);
      setFormulaAcknowledged(false);
    } catch (err) {
      if (!isCurrentApply()) {
        return;
      }
      if (err instanceof ExcelReadError) {
        setError(err.code ? `${err.message} (Code: ${err.code})` : err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to create cleaned worksheet in Excel.');
      }
    } finally {
      if (isCurrentApply()) {
        setIsApplying(false);
      }
    }
  };

  const canPreview = Boolean(
    rangeData &&
      !rangeData.isEmpty &&
      !isPreviewing &&
      (operation !== 'find_replace' || searchValue !== '') &&
      (operation !== 'fill_missing' || fillValue.trim() !== '')
  );

  return (
    <section
      aria-label="Manual cleaning toolbox"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Wrench className="h-4 w-4 shrink-0 text-navy-muted" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-navy-muted">
            Manual Cleaning Toolbox
          </h2>
        </div>
        <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
          New Sheet Only
        </span>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-navy-muted">
        Preview deterministic cleaning changes first. Approved results are always written to a{' '}
        <strong>new worksheet</strong>; original data is never overwritten.
      </p>

      {!rangeData ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
          <p>
            Click <strong>Read Selected Range</strong> first to load worksheet data before cleaning.
          </p>
        </div>
      ) : rangeData.isEmpty ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
          <p>The loaded range is empty. Select a range with data to clean.</p>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {/* Operation selector */}
          <div>
            <label htmlFor="clean-operation" className="block text-[11px] font-semibold text-navy">
              Operation
            </label>
            <select
              id="clean-operation"
              value={operation}
              onChange={(e) => setOperation(e.target.value as ManualCleanOperationType)}
              className="mt-1 w-full rounded-md border border-surface-border bg-surface px-2.5 py-1.5 text-xs text-navy focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            >
              {OPERATIONS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-navy-subtle">{activeOpMeta.hint}</p>
          </div>

          {/* Operation-specific options */}
          {operation === 'find_replace' && (
            <div className="space-y-2 rounded-md border border-surface-border bg-surface-muted p-2.5">
              <div>
                <label htmlFor="find-value" className="block text-[11px] font-medium text-navy">
                  Find text
                </label>
                <input
                  id="find-value"
                  type="text"
                  value={searchValue}
                  onChange={(e) => {
                    setSearchValue(e.target.value);
                    setPreview(null);
                    setApproved(false);
                  }}
                  placeholder="Enter text to find..."
                  className="mt-1 w-full rounded-md border border-surface-border bg-surface px-2 py-1.5 text-xs text-navy focus:border-brand focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="replace-value" className="block text-[11px] font-medium text-navy">
                  Replace with
                </label>
                <input
                  id="replace-value"
                  type="text"
                  value={replacementValue}
                  onChange={(e) => {
                    setReplacementValue(e.target.value);
                    setPreview(null);
                    setApproved(false);
                  }}
                  placeholder="Replacement text (leave blank to remove)"
                  className="mt-1 w-full rounded-md border border-surface-border bg-surface px-2 py-1.5 text-xs text-navy focus:border-brand focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1 text-navy">
                    <input
                      type="radio"
                      name="matchMode"
                      checked={matchMode === 'exact'}
                      onChange={() => {
                        setMatchMode('exact');
                        setPreview(null);
                        setApproved(false);
                      }}
                    />
                    Exact match
                  </label>
                  <label className="inline-flex items-center gap-1 text-navy">
                    <input
                      type="radio"
                      name="matchMode"
                      checked={matchMode === 'contains'}
                      onChange={() => {
                        setMatchMode('contains');
                        setPreview(null);
                        setApproved(false);
                      }}
                    />
                    Contains
                  </label>
                </div>
                <label className="inline-flex items-center gap-1 text-navy-muted">
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => {
                      setCaseSensitive(e.target.checked);
                      setPreview(null);
                      setApproved(false);
                    }}
                  />
                  Match case
                </label>
              </div>
            </div>
          )}

          {operation === 'change_case' && (
            <div className="rounded-md border border-surface-border bg-surface-muted p-2.5">
              <p className="text-[11px] font-medium text-navy">Text casing</p>
              <div className="mt-1.5 flex gap-1.5">
                {(
                  [
                    ['upper', 'UPPERCASE'],
                    ['lower', 'lowercase'],
                    ['title', 'Title Case'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setCaseMode(id);
                      setPreview(null);
                      setApproved(false);
                    }}
                    className={`flex-1 rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                      caseMode === id
                        ? 'border-brand bg-brand-soft text-brand'
                        : 'border-surface-border bg-surface text-navy-muted hover:text-navy'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {operation === 'fill_missing' && (
            <div className="rounded-md border border-surface-border bg-surface-muted p-2.5">
              <label htmlFor="fill-value" className="block text-[11px] font-medium text-navy">
                Replacement value for blank cells
              </label>
              <input
                id="fill-value"
                type="text"
                value={fillValue}
                onChange={(e) => {
                  setFillValue(e.target.value);
                  setPreview(null);
                  setApproved(false);
                }}
                placeholder="e.g., N/A, Unknown, 0"
                className="mt-1 w-full rounded-md border border-surface-border bg-surface px-2 py-1.5 text-xs text-navy focus:border-brand focus:outline-none"
              />
            </div>
          )}

          {/* Column selector */}
          {supportsColumnSelection && totalCols > 0 && (
            <div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-navy">
                  Target columns{' '}
                  <span className="font-normal text-navy-subtle">
                    ({selectedCols.length === 0 ? 'All columns' : `${selectedCols.length} selected`})
                  </span>
                </span>
                {selectedCols.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCols([]);
                      setPreview(null);
                      setApproved(false);
                    }}
                    className="text-[10px] font-medium text-brand hover:underline"
                  >
                    Use all
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex max-h-24 flex-wrap gap-1.5 overflow-auto">
                {colLabels.map((label, idx) => {
                  const active = selectedCols.includes(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleColumn(idx)}
                      className={`max-w-[140px] truncate rounded border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                        active
                          ? 'border-brand bg-brand-soft text-brand'
                          : 'border-surface-border bg-surface text-navy-muted hover:text-navy'
                      }`}
                      title={label}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Preview button */}
          <button
            type="button"
            onClick={() => void handlePreview()}
            disabled={!canPreview}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-navy-soft bg-surface px-3 py-2 text-xs font-semibold text-navy transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:border-surface-border disabled:bg-surface-subtle disabled:text-navy-subtle"
          >
            {isPreviewing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Generating Preview...
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                Preview Changes
              </>
            )}
          </button>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-900"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
              <p className="text-[11px]">{error}</p>
            </div>
          )}

          {downloadedFilename && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-md border border-brand-border bg-brand-soft p-2.5 text-xs text-brand"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Downloaded &ldquo;{downloadedFilename}&rdquo;</p>
                <p className="mt-0.5 text-[11px]">
                  Your original uploaded file was never modified. Other worksheets were preserved
                  for .xlsx uploads.
                </p>
              </div>
            </div>
          )}

          {createdResult && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-md border border-brand-border bg-brand-soft p-2.5 text-xs text-brand"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Created worksheet &ldquo;{createdResult.sheetName}&rdquo;</p>
                <p className="mt-0.5 text-[11px]">
                  Wrote {createdResult.rowCount} rows &times; {createdResult.columnCount} columns.
                  Your original worksheet was not modified.
                </p>
              </div>
            </div>
          )}

          {/* Before / After Preview */}
          {preview && (
            <div className="space-y-3 border-t border-surface-border pt-3">
              <div>
                <p className="text-xs font-semibold text-navy">Preview Summary</p>
                <p className="mt-0.5 text-[11px] text-navy-muted">{preview.summary}</p>
              </div>

              <dl className="grid grid-cols-3 gap-1.5 text-[11px]">
                <div className="rounded-md border border-surface-border bg-surface-muted p-2">
                  <dt className="text-[10px] text-navy-subtle">Changed Cells</dt>
                  <dd className="font-semibold text-navy">{preview.changed_cell_count}</dd>
                </div>
                <div className="rounded-md border border-surface-border bg-surface-muted p-2">
                  <dt className="text-[10px] text-navy-subtle">Affected Rows</dt>
                  <dd className="font-semibold text-navy">{preview.affected_rows_count}</dd>
                </div>
                <div className="rounded-md border border-surface-border bg-surface-muted p-2">
                  <dt className="text-[10px] text-navy-subtle">Removed Rows</dt>
                  <dd className="font-semibold text-navy">{preview.removed_row_count}</dd>
                </div>
              </dl>

              {preview.warnings.length > 0 && (
                <div className="space-y-1.5">
                  {preview.warnings.map((warning, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900"
                    >
                      <AlertTriangle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                        aria-hidden="true"
                      />
                      <p>{warning}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Preview tabs */}
              <div className="flex gap-1 rounded-md border border-surface-border bg-surface-subtle p-1">
                {(
                  [
                    ['changes', `Changes (${preview.changes.length})`],
                    ['before', 'Before'],
                    ['after', 'After'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPreviewTab(id)}
                    className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                      previewTab === id
                        ? 'bg-surface text-navy shadow-sm'
                        : 'text-navy-muted hover:text-navy'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {previewTab === 'changes' && (
                <div>
                  {preview.changes.length === 0 ? (
                    <p className="rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
                      {preview.removed_row_count > 0
                        ? `Duplicate rows to remove (row numbers): ${preview.removed_row_numbers.join(', ')}. Switch to the After tab to review the kept rows.`
                        : 'No individual cell modifications to display.'}
                    </p>
                  ) : (
                    <div className="max-h-60 overflow-auto rounded-md border border-surface-border">
                      <table className="min-w-full border-collapse text-left text-[11px]">
                        <thead className="sticky top-0 z-10 bg-surface-subtle text-navy-subtle">
                          <tr>
                            <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1.5 font-medium">
                              Cell
                            </th>
                            <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1.5 font-medium">
                              Column
                            </th>
                            <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1.5 font-medium">
                              Before
                            </th>
                            <th className="whitespace-nowrap border-b border-surface-border px-2 py-1.5 font-medium">
                              After
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-border bg-surface">
                          {preview.changes.map((chg, idx) => (
                            <tr key={`${chg.location}-${idx}`} className="hover:bg-surface-muted">
                              <td className="whitespace-nowrap border-r border-surface-border px-2 py-1 font-mono text-[10px] text-navy">
                                {chg.location}
                              </td>
                              <td className="whitespace-nowrap border-r border-surface-border px-2 py-1 text-navy-muted">
                                {chg.column_name}
                              </td>
                              <td className="max-w-[110px] truncate border-r border-surface-border bg-red-50/40 px-2 py-1 font-mono text-[10px] text-red-800" title={chg.before}>
                                {chg.before || '—'}
                              </td>
                              <td className="max-w-[110px] truncate bg-brand-soft/60 px-2 py-1 font-mono text-[10px] text-brand" title={chg.after}>
                                {chg.after || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {preview.changes_truncated && (
                    <p className="mt-1 text-[10px] text-navy-subtle">
                      Showing first {preview.changes.length} of {preview.total_changes_count} cell
                      changes.
                    </p>
                  )}
                </div>
              )}

              {previewTab === 'before' && <DataGridPreview values={preview.original_values} />}
              {previewTab === 'after' && <DataGridPreview values={preview.cleaned_values} />}

              {/* Explicit approval section */}
              <div className="space-y-2 rounded-md border border-surface-border bg-surface-muted p-2.5">
                <label className="flex cursor-pointer items-start gap-2 text-[11px] text-navy">
                  <input
                    type="checkbox"
                    checked={approved}
                    onChange={(e) => setApproved(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I reviewed the Before/After preview and approve creating a{' '}
                    <strong>new worksheet</strong> with these cleaned values.
                  </span>
                </label>

                {preview.contains_formulas && (
                  <label className="flex cursor-pointer items-start gap-2 text-[11px] text-amber-900">
                    <input
                      type="checkbox"
                      checked={formulaAcknowledged}
                      onChange={(e) => setFormulaAcknowledged(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I understand that {preview.formula_cell_count} formula{' '}
                      {preview.formula_cell_count === 1 ? 'cell' : 'cells'} will be written as
                      calculated values (not copied formulas).
                    </span>
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => void handleCreateWorksheet()}
                  disabled={!canCreateWorksheet}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                >
                  {isApplying ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      {isExcel ? 'Creating Worksheet...' : 'Preparing Download...'}
                    </>
                  ) : isExcel ? (
                    <>
                      <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Create Cleaned Worksheet
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download Cleaned Excel (.xlsx)
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
