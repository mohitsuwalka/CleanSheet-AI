import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FilePlus2,
  FileText,
  History,
  Info,
  Loader2,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import {
  exportCleanedWorkbook,
  previewCleaningPipeline,
  triggerBlobDownload,
} from '../services/apiClient';
import { createCleanedWorksheet, ExcelReadError } from '../services/excelService';
import {
  buildCsvQualityReport,
  buildHtmlQualityReport,
  sanitizeReportFilename,
  type SafeOperationSummary,
} from '../utils/qualityReportExport';
import type {
  ManualCleanOperationType,
  PipelinePreviewResponse,
  PipelineStepInput,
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
const MAX_QUEUED_STEPS = 20;
const MAX_SESSION_HISTORY_ENTRIES = 50;

interface SessionHistoryEntry {
  id: number;
  timestamp: string;
  status: 'previewed' | 'worksheet_created' | 'download_initiated';
  datasetName: string;
  sheetName: string;
  stepCount: number;
  steps: Array<{
    order: number;
    label: string;
    detail: string;
    changedCells?: number;
    removedRows?: number;
  }>;
  changedCellCount: number;
  affectedRowsCount: number;
  removedRowCount: number;
  beforeScore: number | null;
  afterScore: number | null;
  scoreDelta: number | null;
  outputTarget?: string;
}

interface SessionHistoryState {
  ownerRange: ExcelRangeData | null;
  ownerDatasetKey?: number;
  entries: SessionHistoryEntry[];
}

function buildSafeStepDetail(step: QueuedStep): string {
  const cols = step.input.column_indices;
  const scope =
    cols && cols.length > 0
      ? `${cols.length} selected ${cols.length === 1 ? 'column' : 'columns'}`
      : 'All columns';

  if (step.input.operation === 'find_replace') {
    const mode = step.input.params.match_mode === 'contains' ? 'Contains match' : 'Exact match';
    const casing = step.input.params.case_sensitive ? 'case-sensitive' : 'case-insensitive';
    return `${mode}, ${casing} · ${scope}`;
  }
  if (step.input.operation === 'change_case') {
    const cm = step.input.params.case_mode;
    const caseLabel =
      cm === 'upper' ? 'UPPERCASE' : cm === 'lower' ? 'lowercase' : 'Title Case';
    return `${caseLabel} · ${scope}`;
  }
  if (step.input.operation === 'fill_missing') {
    return `Explicit fill value · ${scope}`;
  }
  if (step.input.operation === 'remove_duplicates') {
    return 'All columns (keep first occurrence)';
  }
  return `Trim leading/trailing spaces · ${scope}`;
}

function formatHistoryTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return iso;
  }
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

interface QueuedStep {
  id: string;
  label: string;
  detail: string;
  input: PipelineStepInput;
}

interface QueueHistoryState {
  ownerRange: ExcelRangeData | null;
  ownerDatasetKey?: number;
  history: QueuedStep[][];
  index: number;
}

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

  // Draft operation configuration (never mutates already queued steps)
  const [searchValue, setSearchValue] = useState<string>('');
  const [replacementValue, setReplacementValue] = useState<string>('');
  const [matchMode, setMatchMode] = useState<MatchMode>('exact');
  const [caseSensitive, setCaseSensitive] = useState<boolean>(false);
  const [caseMode, setCaseMode] = useState<CaseMode>('title');
  const [fillValue, setFillValue] = useState<string>('');

  // Immutable Applied Steps history bound directly to its owning dataset identity.
  // If rangeData or datasetKey changes, derived activeSteps immediately becomes []
  // during render — preventing any cross-dataset pipeline POST before useEffect runs.
  const [historyState, setHistoryState] = useState<QueueHistoryState>({
    ownerRange: rangeData,
    ownerDatasetKey: datasetKey,
    history: [[]],
    index: 0,
  });
  const nextStepIdRef = useRef<number>(1);

  const historyMatchesDataset =
    historyState.ownerRange === rangeData &&
    historyState.ownerDatasetKey === datasetKey;
  const activeHistory = historyMatchesDataset ? historyState.history : [[]];
  const activeHistoryIndex = historyMatchesDataset ? historyState.index : 0;
  const activeSteps = activeHistory[activeHistoryIndex] ?? [];
  const activeStepsKey = activeSteps.map((step) => step.id).join('|');
  const canUndo = activeHistoryIndex > 0;
  const canRedo = activeHistoryIndex < activeHistory.length - 1;
  const isQueueFull = activeSteps.length >= MAX_QUEUED_STEPS;

  // Preview & approval state
  const [preview, setPreview] = useState<PipelinePreviewResponse | null>(null);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('changes');
  const [showQualityBreakdown, setShowQualityBreakdown] = useState<boolean>(false);
  const [showSessionHistory, setShowSessionHistory] = useState<boolean>(false);
  const [reportFeedback, setReportFeedback] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [approved, setApproved] = useState<boolean>(false);
  const [formulaAcknowledged, setFormulaAcknowledged] = useState<boolean>(false);

  // Memory-only, dataset-scoped cleaning history (bounded to MAX_SESSION_HISTORY_ENTRIES).
  const [sessionHistoryState, setSessionHistoryState] = useState<SessionHistoryState>({
    ownerRange: rangeData,
    ownerDatasetKey: datasetKey,
    entries: [],
  });
  const nextHistoryEntryIdRef = useRef<number>(1);
  const sessionHistoryMatchesDataset =
    sessionHistoryState.ownerRange === rangeData &&
    sessionHistoryState.ownerDatasetKey === datasetKey;
  const sessionHistoryEntries = sessionHistoryMatchesDataset
    ? sessionHistoryState.entries
    : [];

  const appendSessionHistoryEntry = (
    ownerRange: ExcelRangeData,
    ownerDatasetKey: number | undefined,
    entry: Omit<SessionHistoryEntry, 'id'>
  ) => {
    const id = nextHistoryEntryIdRef.current;
    nextHistoryEntryIdRef.current += 1;
    const fullEntry: SessionHistoryEntry = { ...entry, id };

    setSessionHistoryState((prev) => {
      const sameOwner =
        prev.ownerRange === ownerRange && prev.ownerDatasetKey === ownerDatasetKey;
      const baseEntries = sameOwner ? prev.entries : [];
      const nextEntries = [fullEntry, ...baseEntries].slice(0, MAX_SESSION_HISTORY_ENTRIES);
      return {
        ownerRange,
        ownerDatasetKey,
        entries: nextEntries,
      };
    });
  };

  // Request & write state
  const [isPreviewing, setIsPreviewing] = useState<boolean>(false);
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<CreatedWorksheetResult | null>(null);
  const [downloadedFilename, setDownloadedFilename] = useState<string | null>(null);

  // Synchronous dataset/queue refs + request tracking to eliminate async race windows.
  const latestContextRef = useRef<{
    rangeData: ExcelRangeData | null;
    datasetKey?: number;
    stepsKey: string;
  }>({ rangeData, datasetKey, stepsKey: activeStepsKey });
  latestContextRef.current = { rangeData, datasetKey, stepsKey: activeStepsKey };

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

  // Reset queue history, column selection, preview, approval, and in-flight requests
  // whenever the underlying dataset or worksheet changes.
  useEffect(() => {
    cancelPendingRequests();
    setHistoryState({
      ownerRange: rangeData,
      ownerDatasetKey: datasetKey,
      history: [[]],
      index: 0,
    });
    setSelectedCols([]);
    setPreview(null);
    setShowQualityBreakdown(false);
    setSessionHistoryState({
      ownerRange: rangeData,
      ownerDatasetKey: datasetKey,
      entries: [],
    });
    setReportFeedback(null);
    setReportError(null);
    setApproved(false);
    setFormulaAcknowledged(false);
    setIsPreviewing(false);
    setIsApplying(false);
    setError(null);
    setCreatedResult(null);
    setDownloadedFilename(null);
  }, [rangeData, datasetKey]);

  // Cancel any in-flight preview request on unmount.
  useEffect(() => {
    return () => {
      cancelPendingRequests();
    };
  }, []);

  // Recompute the combined pipeline preview from ORIGINAL rangeData.values
  // whenever the active Applied Steps queue changes.
  useEffect(() => {
    cancelPendingRequests();
    setApproved(false);
    setFormulaAcknowledged(false);
    setCreatedResult(null);
    setDownloadedFilename(null);
    setError(null);

    // Ownership guard prevents any pipeline request from being created with
    // stale steps belonging to a previous dataset or worksheet.
    if (
      !historyMatchesDataset ||
      !rangeData ||
      rangeData.isEmpty ||
      activeSteps.length === 0
    ) {
      setPreview(null);
      setIsPreviewing(false);
      return;
    }

    const requestId = previewRequestIdRef.current;
    const requestRange = rangeData;
    const requestDatasetKey = datasetKey;
    const requestStepsKey = activeStepsKey;
    const requestStepSnapshots = activeSteps.map((step) => step);
    const requestSteps = requestStepSnapshots.map((step) => step.input);
    const requestDatasetName = sourceFile?.name ?? requestRange.sheetName;
    const controller = new AbortController();
    previewAbortRef.current = controller;

    const isCurrentPreview = () =>
      previewRequestIdRef.current === requestId &&
      latestContextRef.current.rangeData === requestRange &&
      latestContextRef.current.datasetKey === requestDatasetKey &&
      latestContextRef.current.stepsKey === requestStepsKey;

    setIsPreviewing(true);
    setReportFeedback(null);
    setReportError(null);

    void (async () => {
      try {
        const result = await previewCleaningPipeline(
          {
            sheet_name: requestRange.sheetName,
            source_address: requestRange.address,
            values: requestRange.values,
            formulas: requestRange.formulas,
            steps: requestSteps,
          },
          { signal: controller.signal }
        );
        if (!isCurrentPreview()) {
          return;
        }
        setPreview(result);
        setPreviewTab(
          result.changes.length > 0
            ? 'changes'
            : result.removed_row_count > 0
              ? 'after'
              : 'changes'
        );

        const summaryLookup = new Map(
          result.step_summaries.map((item) => [item.step_id, item])
        );
        const stepSnapshots = requestStepSnapshots.map((step, idx) => {
          const stepSummary = summaryLookup.get(step.id);
          return {
            order: idx + 1,
            label: step.label,
            detail: buildSafeStepDetail(step),
            changedCells: stepSummary?.changed_cell_count,
            removedRows: stepSummary?.removed_row_count,
          };
        });
        appendSessionHistoryEntry(requestRange, requestDatasetKey, {
          timestamp: new Date().toISOString(),
          status: 'previewed',
          datasetName: requestDatasetName,
          sheetName: requestRange.sheetName,
          stepCount: stepSnapshots.length,
          steps: stepSnapshots,
          changedCellCount: result.changed_cell_count,
          affectedRowsCount: result.affected_rows_count,
          removedRowCount: result.removed_row_count,
          beforeScore: result.quality_comparison?.before_score ?? null,
          afterScore: result.quality_comparison?.after_score ?? null,
          scoreDelta: result.quality_comparison?.score_delta ?? null,
        });
      } catch (err) {
        if (
          !isCurrentPreview() ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        setPreview(null);
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to generate combined cleaning preview.'
        );
      } finally {
        if (isCurrentPreview()) {
          previewAbortRef.current = null;
          setIsPreviewing(false);
        }
      }
    })();
    // activeStepsKey uniquely identifies the exact immutable step sequence;
    // historyMatchesDataset guards against cross-dataset requests during switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStepsKey, historyMatchesDataset, rangeData, datasetKey]);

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
  };

  const pushHistorySnapshot = (nextSteps: QueuedStep[]) => {
    const truncated = activeHistory.slice(0, activeHistoryIndex + 1);
    const updated = [...truncated, nextSteps];
    setHistoryState({
      ownerRange: rangeData,
      ownerDatasetKey: datasetKey,
      history: updated,
      index: updated.length - 1,
    });
  };

  const buildDraftDetail = (): string => {
    const scope =
      !supportsColumnSelection
        ? 'All columns'
        : selectedCols.length === 0
          ? 'All columns'
          : selectedCols.map((idx) => colLabels[idx] ?? `Col ${idx + 1}`).join(', ');

    if (operation === 'find_replace') {
      const replacementLabel = replacementValue === '' ? '(remove)' : `"${replacementValue}"`;
      const modeLabel = matchMode === 'exact' ? 'exact' : 'contains';
      return `"${searchValue}" → ${replacementLabel} · ${modeLabel}${caseSensitive ? ', case-sensitive' : ''} · ${scope}`;
    }
    if (operation === 'change_case') {
      const caseLabel =
        caseMode === 'upper' ? 'UPPERCASE' : caseMode === 'lower' ? 'lowercase' : 'Title Case';
      return `${caseLabel} · ${scope}`;
    }
    if (operation === 'fill_missing') {
      return `Fill with "${fillValue}" · ${scope}`;
    }
    return scope;
  };

  const canAddStep = Boolean(
    rangeData &&
      !rangeData.isEmpty &&
      !isQueueFull &&
      (operation !== 'find_replace' || searchValue !== '') &&
      (operation !== 'fill_missing' || fillValue.trim() !== '')
  );

  const handleAddStep = () => {
    if (!canAddStep) {
      return;
    }

    const params: Record<string, string | number | boolean | null> = {};
    if (operation === 'find_replace') {
      params.search_value = searchValue;
      params.replacement_value = replacementValue;
      params.match_mode = matchMode;
      params.case_sensitive = caseSensitive;
    } else if (operation === 'change_case') {
      params.case_mode = caseMode;
    } else if (operation === 'fill_missing') {
      params.fill_value = fillValue;
    }

    const id = `manual-step-${nextStepIdRef.current}`;
    nextStepIdRef.current += 1;

    const newStep: QueuedStep = {
      id,
      label: activeOpMeta.label,
      detail: buildDraftDetail(),
      input: {
        step_id: id,
        operation,
        column_indices:
          supportsColumnSelection && selectedCols.length > 0 ? [...selectedCols] : null,
        params,
      },
    };

    pushHistorySnapshot([...activeSteps, newStep]);
  };

  const handleRemoveStep = (stepId: string) => {
    const nextSteps = activeSteps.filter((step) => step.id !== stepId);
    if (nextSteps.length === activeSteps.length) {
      return;
    }
    pushHistorySnapshot(nextSteps);
  };

  const handleUndo = () => {
    if (!canUndo) {
      return;
    }
    setHistoryState((prev) => {
      if (prev.ownerRange !== rangeData || prev.ownerDatasetKey !== datasetKey) {
        return prev;
      }
      return { ...prev, index: Math.max(0, prev.index - 1) };
    });
  };

  const handleRedo = () => {
    if (!canRedo) {
      return;
    }
    setHistoryState((prev) => {
      if (prev.ownerRange !== rangeData || prev.ownerDatasetKey !== datasetKey) {
        return prev;
      }
      return { ...prev, index: Math.min(prev.history.length - 1, prev.index + 1) };
    });
  };

  const handleClearAll = () => {
    if (activeSteps.length === 0) {
      return;
    }
    pushHistorySnapshot([]);
  };

  const canCreateWorksheet = Boolean(
    (isExcel || canExportFile) &&
      preview &&
      activeSteps.length > 0 &&
      approved &&
      (!preview.contains_formulas || formulaAcknowledged) &&
      !isPreviewing &&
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
    const requestStepsKey = activeStepsKey;
    const requestPreviewSnapshot = preview;
    const requestStepSnapshots = activeSteps.map((step) => step);
    const requestDatasetName = sourceFile?.name ?? requestRange?.sheetName ?? 'dataset';
    const isCurrentApply = () =>
      applyRequestIdRef.current === requestId &&
      latestContextRef.current.rangeData === requestRange &&
      latestContextRef.current.datasetKey === requestDatasetKey &&
      latestContextRef.current.stepsKey === requestStepsKey;

    const buildApplyHistorySteps = () => {
      const summaryLookup = new Map(
        requestPreviewSnapshot.step_summaries.map((item) => [item.step_id, item])
      );
      return requestStepSnapshots.map((step, idx) => {
        const stepSummary = summaryLookup.get(step.id);
        return {
          order: idx + 1,
          label: step.label,
          detail: buildSafeStepDetail(step),
          changedCells: stepSummary?.changed_cell_count,
          removedRows: stepSummary?.removed_row_count,
        };
      });
    };

    setIsApplying(true);
    setError(null);
    setCreatedResult(null);
    setDownloadedFilename(null);
    try {
      if (isExcel) {
        const result = await createCleanedWorksheet(preview.cleaned_values, 'Cleaned Data');
        if (!isCurrentApply() || !requestRange) {
          return;
        }
        setCreatedResult(result);
        appendSessionHistoryEntry(requestRange, requestDatasetKey, {
          timestamp: new Date().toISOString(),
          status: 'worksheet_created',
          datasetName: requestDatasetName,
          sheetName: requestRange.sheetName,
          stepCount: requestStepSnapshots.length,
          steps: buildApplyHistorySteps(),
          changedCellCount: requestPreviewSnapshot.changed_cell_count,
          affectedRowsCount: requestPreviewSnapshot.affected_rows_count,
          removedRowCount: requestPreviewSnapshot.removed_row_count,
          beforeScore: requestPreviewSnapshot.quality_comparison?.before_score ?? null,
          afterScore: requestPreviewSnapshot.quality_comparison?.after_score ?? null,
          scoreDelta: requestPreviewSnapshot.quality_comparison?.score_delta ?? null,
          outputTarget: result.sheetName,
        });
      } else if (sourceFile) {
        const { blob, downloadName } = await exportCleanedWorkbook({
          cleanedValues: preview.cleaned_values,
          originalFilename: sourceFile.name,
          sheetName: 'Cleaned Data',
          originalFile: sourceFile,
        });
        if (!isCurrentApply() || !requestRange) {
          return;
        }
        triggerBlobDownload(blob, downloadName);
        setDownloadedFilename(downloadName);
        appendSessionHistoryEntry(requestRange, requestDatasetKey, {
          timestamp: new Date().toISOString(),
          status: 'download_initiated',
          datasetName: requestDatasetName,
          sheetName: requestRange.sheetName,
          stepCount: requestStepSnapshots.length,
          steps: buildApplyHistorySteps(),
          changedCellCount: requestPreviewSnapshot.changed_cell_count,
          affectedRowsCount: requestPreviewSnapshot.affected_rows_count,
          removedRowCount: requestPreviewSnapshot.removed_row_count,
          beforeScore: requestPreviewSnapshot.quality_comparison?.before_score ?? null,
          afterScore: requestPreviewSnapshot.quality_comparison?.after_score ?? null,
          scoreDelta: requestPreviewSnapshot.quality_comparison?.score_delta ?? null,
          outputTarget: downloadName,
        });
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

  const canDownloadReport = Boolean(
    rangeData && !rangeData.isEmpty && preview && !isPreviewing && activeSteps.length > 0 && historyMatchesDataset
  );

  const handleDownloadReport = (format: 'html' | 'csv') => {
    if (!canDownloadReport || !rangeData || !preview) {
      return;
    }
    setReportFeedback(null);
    setReportError(null);
    try {
      const datasetName = sourceFile?.name ?? rangeData.sheetName;
      const operations: SafeOperationSummary[] = activeSteps.map((step, idx) => {
        const summary = stepSummaryMap.get(step.id);
        return {
          order: idx + 1,
          label: step.label,
          safeDetail: buildSafeStepDetail(step),
          changedCells: summary?.changed_cell_count,
          removedRows: summary?.removed_row_count,
        };
      });

      const reportInput = {
        generatedAt: new Date().toISOString(),
        datasetName,
        sheetName: rangeData.sheetName,
        sourceAddress: rangeData.address,
        rowCount: rangeData.rowCount,
        columnCount: rangeData.columnCount,
        changedCellCount: preview.changed_cell_count,
        affectedRowsCount: preview.affected_rows_count,
        removedRowCount: preview.removed_row_count,
        containsFormulas: preview.contains_formulas,
        formulaCellCount: preview.formula_cell_count,
        warnings: preview.warnings,
        operations,
        qualityComparison: preview.quality_comparison,
      };

      const filename = sanitizeReportFilename(datasetName, format);
      const content =
        format === 'html'
          ? buildHtmlQualityReport(reportInput)
          : buildCsvQualityReport(reportInput);
      const mimeType =
        format === 'html' ? 'text/html;charset=utf-8' : 'text/csv;charset=utf-8';

      const blob = new Blob([content], { type: mimeType });
      triggerBlobDownload(blob, filename);
      setReportFeedback(
        format === 'html'
          ? `Report download initiated: ${filename} (open and Print → Save as PDF).`
          : `CSV summary download initiated: ${filename}.`
      );
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'Unable to generate the quality report.'
      );
    }
  };

  const stepSummaryMap = new Map(
    (preview?.step_summaries ?? []).map((item) => [item.step_id, item])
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
            {isExcel ? (
              <>
                Click <strong>Read Selected Range</strong> first to load worksheet data before
                cleaning.
              </>
            ) : (
              'Upload an .xlsx or .csv file, or click Try Sample Dataset, to begin cleaning.'
            )}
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
                  onChange={(e) => setSearchValue(e.target.value)}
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
                  onChange={(e) => setReplacementValue(e.target.value)}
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
                      onChange={() => setMatchMode('exact')}
                    />
                    Exact match
                  </label>
                  <label className="inline-flex items-center gap-1 text-navy">
                    <input
                      type="radio"
                      name="matchMode"
                      checked={matchMode === 'contains'}
                      onChange={() => setMatchMode('contains')}
                    />
                    Contains
                  </label>
                </div>
                <label className="inline-flex items-center gap-1 text-navy-muted">
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => setCaseSensitive(e.target.checked)}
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
                    onClick={() => setCaseMode(id)}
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
                onChange={(e) => setFillValue(e.target.value)}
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
                    onClick={() => setSelectedCols([])}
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

          {/* Add Step button */}
          <div className="space-y-1">
            <button
              type="button"
              onClick={handleAddStep}
              disabled={!canAddStep}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-navy-soft bg-surface px-3 py-2 text-xs font-semibold text-navy transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:border-surface-border disabled:bg-surface-subtle disabled:text-navy-subtle"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Step to Queue
            </button>
            {isQueueFull && (
              <p className="text-center text-[10px] text-amber-800">
                Maximum of {MAX_QUEUED_STEPS} queued steps reached. Remove a step to add another.
              </p>
            )}
          </div>

          {/* Applied Cleaning Steps Queue */}
          <div className="space-y-2 rounded-md border border-surface-border bg-surface-muted p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <p className="text-[11px] font-semibold text-navy">Applied Steps</p>
                <span className="rounded border border-surface-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-navy-subtle">
                  {activeSteps.length}/{MAX_QUEUED_STEPS}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo}
                  aria-label="Undo last step change"
                  title="Undo"
                  className="inline-flex items-center gap-1 rounded border border-surface-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-navy-muted hover:text-navy disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Undo2 className="h-3 w-3" aria-hidden="true" />
                  Undo
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo}
                  aria-label="Redo step change"
                  title="Redo"
                  className="inline-flex items-center gap-1 rounded border border-surface-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-navy-muted hover:text-navy disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Redo2 className="h-3 w-3" aria-hidden="true" />
                  Redo
                </button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  disabled={activeSteps.length === 0}
                  aria-label="Clear all queued steps"
                  title="Clear All"
                  className="inline-flex items-center gap-1 rounded border border-surface-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Clear All
                </button>
              </div>
            </div>

            {activeSteps.length === 0 ? (
              <p className="text-[11px] text-navy-subtle">
                No steps queued yet. Configure an operation above and click{' '}
                <strong>Add Step to Queue</strong>.
              </p>
            ) : (
              <ol className="space-y-1.5">
                {activeSteps.map((step, idx) => {
                  const summary = stepSummaryMap.get(step.id);
                  return (
                    <li
                      key={step.id}
                      className="flex items-start justify-between gap-2 rounded border border-surface-border bg-surface px-2 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-navy">
                          <span className="mr-1 text-navy-subtle">{idx + 1}.</span>
                          {step.label}
                        </p>
                        <p className="truncate text-[10px] text-navy-subtle" title={step.detail}>
                          {step.detail}
                        </p>
                        {summary && (
                          <p className="mt-0.5 text-[10px] text-brand">
                            {summary.changed_cell_count} cell{' '}
                            {summary.changed_cell_count === 1 ? 'edit' : 'edits'}
                            {summary.removed_row_count > 0
                              ? ` · ${summary.removed_row_count} ${
                                  summary.removed_row_count === 1 ? 'row' : 'rows'
                                } removed`
                              : ''}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveStep(step.id)}
                        aria-label={`Remove step ${idx + 1}: ${step.label}`}
                        className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-surface-border bg-surface text-navy-muted hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}

            {isPreviewing && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-1.5 text-[11px] text-navy-muted"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" aria-hidden="true" />
                Recalculating combined preview...
              </div>
            )}
          </div>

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

              {/* Before & After Data Quality Score */}
              {preview.quality_comparison ? (
                <div
                  aria-label="Before and after data quality score"
                  className="space-y-2 rounded-md border border-surface-border bg-surface-muted p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <p className="text-[11px] font-semibold text-navy">Data Quality Score</p>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        preview.quality_comparison.status === 'improved'
                          ? 'border-brand-border bg-brand-soft text-brand'
                          : preview.quality_comparison.status === 'decreased'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-surface-border bg-surface text-navy-muted'
                      }`}
                    >
                      {preview.quality_comparison.status === 'improved'
                        ? `+${preview.quality_comparison.score_delta.toFixed(1)} pts improved`
                        : preview.quality_comparison.status === 'decreased'
                          ? `${preview.quality_comparison.score_delta.toFixed(1)} pts decreased`
                          : 'No score change'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <div className="rounded border border-surface-border bg-surface p-2">
                      <p className="text-[10px] text-navy-subtle">Before</p>
                      <p className="font-semibold text-navy">
                        {preview.quality_comparison.before_score.toFixed(1)}
                        <span className="font-normal text-navy-subtle"> / 100</span>
                      </p>
                      <p className="text-[10px] text-navy-muted">
                        {preview.quality_comparison.before_grade}
                      </p>
                    </div>
                    <div className="rounded border border-surface-border bg-surface p-2">
                      <p className="text-[10px] text-navy-subtle">After</p>
                      <p className="font-semibold text-navy">
                        {preview.quality_comparison.after_score.toFixed(1)}
                        <span className="font-normal text-navy-subtle"> / 100</span>
                      </p>
                      <p className="text-[10px] text-navy-muted">
                        {preview.quality_comparison.after_grade}
                      </p>
                    </div>
                  </div>

                  <p className="text-[10px] leading-snug text-navy-subtle">
                    Recalculated with the same profiler on the original and cleaned datasets.
                    Scores may shift slightly because penalties are rate-based.
                  </p>

                  <button
                    type="button"
                    aria-expanded={showQualityBreakdown}
                    onClick={() => setShowQualityBreakdown((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-brand hover:underline"
                  >
                    {showQualityBreakdown ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {showQualityBreakdown ? 'Hide issue breakdown' : 'View issue breakdown'}
                  </button>

                  {showQualityBreakdown && (
                    <div className="overflow-x-auto rounded border border-surface-border bg-surface">
                      <table className="min-w-full border-collapse text-left text-[10px]">
                        <thead className="bg-surface-subtle text-navy-subtle">
                          <tr>
                            <th className="border-b border-surface-border px-2 py-1 font-medium">
                              Category
                            </th>
                            <th className="border-b border-surface-border px-1.5 py-1 text-right font-medium">
                              Before
                            </th>
                            <th className="border-b border-surface-border px-1.5 py-1 text-right font-medium">
                              After
                            </th>
                            <th className="border-b border-surface-border px-1.5 py-1 text-right font-medium">
                              Diff
                            </th>
                            <th className="border-b border-surface-border px-2 py-1 text-right font-medium">
                              Status
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-border">
                          {preview.quality_comparison.category_deltas.map((item) => (
                            <tr key={item.category}>
                              <td className="px-2 py-1 text-navy">{item.label}</td>
                              <td className="px-1.5 py-1 text-right font-mono text-navy-muted">
                                {item.before_count}
                              </td>
                              <td className="px-1.5 py-1 text-right font-mono text-navy">
                                {item.after_count}
                              </td>
                              <td
                                className={`px-1.5 py-1 text-right font-mono font-medium ${
                                  item.status === 'improved'
                                    ? 'text-brand'
                                    : item.status === 'worse'
                                      ? 'text-amber-800'
                                      : 'text-navy-subtle'
                                }`}
                              >
                                {item.delta > 0 ? `+${item.delta}` : item.delta}
                              </td>
                              <td
                                className={`whitespace-nowrap px-2 py-1 text-right font-medium capitalize ${
                                  item.status === 'improved'
                                    ? 'text-brand'
                                    : item.status === 'worse'
                                      ? 'text-amber-800'
                                      : 'text-navy-subtle'
                                }`}
                              >
                                {item.status}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : (
                preview.quality_comparison === null && (
                  <div className="flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2 text-[11px] text-navy-muted">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
                    <p>
                      Quality score comparison is unavailable because the cleaned dataset has no
                      data rows.
                    </p>
                  </div>
                )
              )}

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

              {/* Downloadable Quality Reports (metadata only, zero raw rows) */}
              <div className="space-y-1.5 rounded-md border border-surface-border bg-surface-muted p-2.5">
                <div className="flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-navy-muted" aria-hidden="true" />
                  <p className="text-[11px] font-semibold text-navy">Quality Report Export</p>
                </div>
                <p className="text-[10px] leading-snug text-navy-subtle">
                  Downloads scores, metrics, and safe operation summaries only — no raw rows,
                  emails, secrets, or literal search/fill text.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleDownloadReport('html')}
                    disabled={!canDownloadReport}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-surface-border bg-surface px-2.5 py-1.5 text-[11px] font-medium text-navy transition-colors hover:border-brand-border hover:bg-brand-soft hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Download Quality Report (.html)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadReport('csv')}
                    disabled={!canDownloadReport}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-surface-border bg-surface px-2.5 py-1.5 text-[11px] font-medium text-navy transition-colors hover:border-brand-border hover:bg-brand-soft hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Download Summary (.csv)
                  </button>
                </div>
                {reportFeedback && (
                  <p role="status" aria-live="polite" className="text-[10px] text-brand">
                    {reportFeedback}
                  </p>
                )}
                {reportError && (
                  <p role="alert" className="text-[10px] text-red-700">
                    {reportError}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Session-only Cleaning History (collapsible, newest first) */}
          <div className="rounded-md border border-surface-border bg-surface-muted p-2.5">
            <button
              type="button"
              aria-expanded={showSessionHistory}
              onClick={() => setShowSessionHistory((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-navy">
                <History className="h-3.5 w-3.5 text-navy-muted" aria-hidden="true" />
                Cleaning History
                <span className="rounded border border-surface-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-navy-subtle">
                  {sessionHistoryEntries.length}
                </span>
              </span>
              {showSessionHistory ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
              )}
            </button>

            {showSessionHistory && (
              <div className="mt-2 space-y-2 border-t border-surface-border pt-2">
                <p className="text-[10px] text-navy-subtle">
                  Session-only history for the current dataset (cleared when switching files or
                  reloading; never stored in browser storage).
                </p>

                {sessionHistoryEntries.length === 0 ? (
                  <p className="text-[11px] text-navy-subtle">
                    No previewed or completed cleaning events recorded yet.
                  </p>
                ) : (
                  <ol className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                    {sessionHistoryEntries.map((entry) => {
                      const statusLabel =
                        entry.status === 'worksheet_created'
                          ? 'Worksheet Created'
                          : entry.status === 'download_initiated'
                            ? 'Download Initiated'
                            : 'Previewed';
                      const statusClass =
                        entry.status === 'previewed'
                          ? 'border-surface-border bg-surface-subtle text-navy-muted'
                          : 'border-brand-border bg-brand-soft text-brand';
                      return (
                        <li
                          key={entry.id}
                          className="space-y-1 rounded border border-surface-border bg-surface p-2 text-[10px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span
                              className={`inline-flex rounded border px-1.5 py-0.5 text-[9px] font-semibold ${statusClass}`}
                            >
                              {statusLabel}
                            </span>
                            <span className="text-[9px] text-navy-subtle">
                              {formatHistoryTimestamp(entry.timestamp)}
                            </span>
                          </div>
                          <p className="truncate font-medium text-navy" title={`${entry.datasetName} (${entry.sheetName})`}>
                            {entry.datasetName} &middot; {entry.sheetName}
                          </p>
                          <p className="text-navy-muted">
                            {entry.stepCount} {entry.stepCount === 1 ? 'step' : 'steps'} &middot;{' '}
                            {entry.changedCellCount} edits &middot; {entry.removedRowCount} removed
                            {entry.beforeScore !== null && entry.afterScore !== null
                              ? ` · Score ${entry.beforeScore.toFixed(1)} → ${entry.afterScore.toFixed(1)}`
                              : ''}
                          </p>
                          {entry.outputTarget && (
                            <p className="truncate text-[9px] text-navy-subtle" title={entry.outputTarget}>
                              Output: {entry.outputTarget}
                            </p>
                          )}
                          <ul className="space-y-0.5 border-t border-surface-border pt-1 text-[9px] text-navy-subtle">
                            {entry.steps.map((s) => (
                              <li key={`${entry.id}-${s.order}`} className="truncate" title={`${s.order}. ${s.label} — ${s.detail}`}>
                                {s.order}. {s.label} ({s.detail})
                              </li>
                            ))}
                          </ul>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
