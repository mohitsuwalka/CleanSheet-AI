import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  Info,
  Loader2,
  Lock,
  Sparkles,
} from 'lucide-react';
import {
  exportCleanedWorkbook,
  generateAIPlan,
  previewCleaningPipeline,
  triggerBlobDownload,
} from '../services/apiClient';
import { createCleanedWorksheet, ExcelReadError } from '../services/excelService';
import type {
  AIPlanResponse,
  ByokCredentials,
  ManualCleanOperationType,
  PipelinePreviewResponse,
} from '../types/api';
import type {
  CreatedWorksheetResult,
  ExcelCellValue,
  ExcelHostInfo,
  ExcelRangeData,
} from '../types/excel';

interface AIDataAssistantCardProps {
  hostInfo: ExcelHostInfo;
  rangeData: ExcelRangeData | null;
  byokSession: ByokCredentials | null;
  sourceFile?: File | null;
}

type PreviewTab = 'changes' | 'before' | 'after';

const EXAMPLE_PROMPTS = [
  'Remove duplicate customer records.',
  'Trim spaces in all text columns.',
  'Convert names to Title Case.',
  'Replace Jaipur with Jodhpur in the City column.',
  'Fill missing Email values with Not Provided.',
  'Remove duplicates and standardize city names.',
];

const OPERATION_LABELS: Record<ManualCleanOperationType, string> = {
  trim_whitespace: 'Trim Spaces',
  remove_duplicates: 'Remove Duplicates',
  find_replace: 'Find and Replace',
  change_case: 'Standardize Text',
  fill_missing: 'Handle Missing Values',
};

const MAX_TABLE_ROWS = 60;
const MAX_TABLE_COLS = 15;

function inferHeaders(rangeData: ExcelRangeData): string[] {
  const firstRow = rangeData.values[0] ?? [];
  return firstRow.map((cell, idx) => {
    if (typeof cell === 'string' && cell.trim() !== '') {
      return cell.trim();
    }
    return `Column ${idx + 1}`;
  });
}

function formatCell(value: ExcelCellValue | undefined): string {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  return String(value);
}

function DataGridTable({ values }: { values: ExcelCellValue[][] }) {
  const visibleRows = values.slice(0, MAX_TABLE_ROWS);
  const totalCols = values[0]?.length ?? 0;
  const visibleCols = Math.min(totalCols, MAX_TABLE_COLS);

  return (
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
            {visibleRows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-surface-muted">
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
            ))}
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

export function AIDataAssistantCard({
  hostInfo,
  rangeData,
  byokSession,
  sourceFile = null,
}: AIDataAssistantCardProps) {
  const isExcel = hostInfo.environment === 'excel';
  const canExportFile = !isExcel && Boolean(sourceFile);
  const [prompt, setPrompt] = useState<string>('');
  const [privacyConsent, setPrivacyConsent] = useState<boolean>(false);

  const [plan, setPlan] = useState<AIPlanResponse | null>(null);
  const [acceptedSteps, setAcceptedSteps] = useState<Record<string, boolean>>({});
  const [pipelinePreview, setPipelinePreview] = useState<PipelinePreviewResponse | null>(null);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('changes');

  const [finalApproved, setFinalApproved] = useState<boolean>(false);
  const [formulaAcknowledged, setFormulaAcknowledged] = useState<boolean>(false);

  const [isPlanning, setIsPlanning] = useState<boolean>(false);
  const [isPreviewing, setIsPreviewing] = useState<boolean>(false);
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<CreatedWorksheetResult | null>(null);
  const [downloadedFilename, setDownloadedFilename] = useState<string | null>(null);

  // Clear stale plans/previews when the loaded Excel range or active BYOK connection changes
  useEffect(() => {
    setPlan(null);
    setAcceptedSteps({});
    setPipelinePreview(null);
    setFinalApproved(false);
    setFormulaAcknowledged(false);
    setError(null);
    setCreatedResult(null);
  }, [rangeData?.address, byokSession?.provider, byokSession?.model, Boolean(byokSession)]);

  const canGeneratePlan = Boolean(
    rangeData &&
      !rangeData.isEmpty &&
      prompt.trim().length >= 3 &&
      privacyConsent &&
      byokSession &&
      !isPlanning
  );

  const handleGeneratePlan = async () => {
    if (!rangeData || !canGeneratePlan || !byokSession) {
      return;
    }

    setIsPlanning(true);
    setError(null);
    setPlan(null);
    setAcceptedSteps({});
    setPipelinePreview(null);
    setFinalApproved(false);
    setFormulaAcknowledged(false);
    setCreatedResult(null);

    const headers = inferHeaders(rangeData);
    // Privacy minimization: send at most 5 data rows as sample context
    const sampleRows = rangeData.values.slice(1, 6);

    try {
      const result = await generateAIPlan(
        {
          prompt: prompt.trim(),
          headers,
          sample_rows: sampleRows,
          row_count: Math.max(1, rangeData.rowCount - 1),
          column_count: rangeData.columnCount,
          has_header: true,
          privacy_consent: privacyConsent,
        },
        byokSession
      );
      setPlan(result);
      const initialAccept: Record<string, boolean> = {};
      for (const step of result.steps) {
        initialAccept[step.step_id] = true;
      }
      setAcceptedSteps(initialAccept);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate cleaning plan.');
    } finally {
      setIsPlanning(false);
    }
  };

  const toggleStep = (stepId: string) => {
    setAcceptedSteps((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
    setPipelinePreview(null);
    setFinalApproved(false);
    setFormulaAcknowledged(false);
  };

  const selectedSteps = plan ? plan.steps.filter((s) => acceptedSteps[s.step_id]) : [];

  const handlePreviewAccepted = async () => {
    if (!rangeData || selectedSteps.length === 0) {
      return;
    }

    setIsPreviewing(true);
    setError(null);
    setPipelinePreview(null);
    setFinalApproved(false);
    setFormulaAcknowledged(false);
    setCreatedResult(null);

    try {
      const result = await previewCleaningPipeline({
        sheet_name: rangeData.sheetName,
        source_address: rangeData.address,
        values: rangeData.values,
        formulas: rangeData.formulas,
        steps: selectedSteps.map((s) => ({
          step_id: s.step_id,
          operation: s.operation,
          column_indices: s.column_indices,
          params: s.params,
        })),
      });
      setPipelinePreview(result);
      setPreviewTab(
        result.changes.length > 0 ? 'changes' : result.removed_row_count > 0 ? 'after' : 'changes'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview accepted steps.');
    } finally {
      setIsPreviewing(false);
    }
  };

  const canCreateWorksheet = Boolean(
    (isExcel || canExportFile) &&
      pipelinePreview &&
      finalApproved &&
      (!pipelinePreview.contains_formulas || formulaAcknowledged) &&
      !isApplying &&
      (pipelinePreview.changed_cell_count > 0 || pipelinePreview.removed_row_count > 0)
  );

  const handleCreateWorksheet = async () => {
    if (!pipelinePreview || !canCreateWorksheet) {
      return;
    }

    setIsApplying(true);
    setError(null);
    setCreatedResult(null);
    setDownloadedFilename(null);

    try {
      if (isExcel) {
        const result = await createCleanedWorksheet(pipelinePreview.cleaned_values, 'Cleaned Data');
        setCreatedResult(result);
      } else if (sourceFile) {
        const { blob, downloadName } = await exportCleanedWorkbook({
          cleanedValues: pipelinePreview.cleaned_values,
          originalFilename: sourceFile.name,
          sheetName: 'Cleaned Data',
          originalFile: sourceFile,
        });
        triggerBlobDownload(blob, downloadName);
        setDownloadedFilename(downloadName);
      }
      setFinalApproved(false);
      setFormulaAcknowledged(false);
    } catch (err) {
      if (err instanceof ExcelReadError) {
        setError(err.code ? `${err.message} (Code: ${err.code})` : err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to create cleaned worksheet in Excel.');
      }
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <section
      aria-label="AI Data Assistant"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-navy-muted">
            AI Data Assistant
          </h2>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
            byokSession
              ? 'border-brand-border bg-brand-soft text-brand'
              : 'border-amber-200 bg-amber-50 text-amber-800'
          }`}
        >
          {byokSession ? 'AI Ready' : 'Not Connected'}
        </span>
      </div>

      {/* AI Provider Status */}
      <div className="mt-2 rounded-md border border-surface-border bg-surface-muted p-2 text-[11px]">
        {byokSession ? (
          <p className="text-navy-muted">
            Active provider: <strong className="text-navy">{byokSession.provider}</strong> (
            <span className="font-mono">{byokSession.model}</span>) &middot; Structured JSON only
            (no arbitrary code execution).
          </p>
        ) : (
          <div className="flex items-start gap-2 text-amber-900">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            <p>
              <strong>Connect your AI provider above</strong> to generate natural-language cleaning
              plans. Your API key stays in memory for this session only.
            </p>
          </div>
        )}
      </div>

      {!rangeData ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
          <p>
            {isExcel ? (
              <>
                Click <strong>Read Selected Range</strong> first to load worksheet headers and
                sample rows.
              </>
            ) : (
              'Upload an .xlsx or .csv file, or click Try Sample Dataset, to load headers and sample rows.'
            )}
          </p>
        </div>
      ) : rangeData.isEmpty ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
          <p>The loaded range is empty. Select a range with data to use AI planning.</p>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {/* Prompt Input */}
          <div>
            <label htmlFor="ai-prompt" className="block text-[11px] font-semibold text-navy">
              Describe how to clean this data
            </label>
            <textarea
              id="ai-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g., Trim spaces, remove duplicates, and fill missing emails with Not Provided."
              className="mt-1 w-full resize-y rounded-md border border-surface-border bg-surface px-2.5 py-2 text-xs text-navy placeholder:text-slate-400 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            />
          </div>

          {/* Example Prompts */}
          <div>
            <p className="text-[10px] font-medium uppercase tracking-wide text-navy-subtle">
              Examples
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {EXAMPLE_PROMPTS.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setPrompt(example)}
                  className="rounded-md border border-surface-border bg-surface-muted px-2 py-1 text-left text-[10px] text-navy-muted transition-colors hover:border-brand-border hover:bg-brand-soft hover:text-brand"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          {/* Explicit Privacy Consent */}
          <div className="rounded-md border border-surface-border bg-surface-muted p-2.5">
            <label className="flex cursor-pointer items-start gap-2 text-[11px] text-navy">
              <input
                type="checkbox"
                checked={privacyConsent}
                onChange={(e) => setPrivacyConsent(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I consent to sending <strong>column headers, row/column counts, up to 5 truncated
                sample rows, and my prompt</strong> to the configured backend AI provider. Full
                worksheet data is not transmitted.
              </span>
            </label>
          </div>

          <button
            type="button"
            onClick={() => void handleGeneratePlan()}
            disabled={!canGeneratePlan}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {isPlanning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Generating Cleaning Plan...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Generate Cleaning Plan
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

          {/* Proposed Plan Review */}
          {plan && (
            <div className="space-y-3 border-t border-surface-border pt-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-navy">Proposed Cleaning Plan</h3>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      plan.status === 'ready'
                        ? 'border-brand-border bg-brand-soft text-brand'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {plan.status === 'ready'
                      ? `${plan.steps.length} ${plan.steps.length === 1 ? 'Step' : 'Steps'}`
                      : plan.status === 'clarification_needed'
                        ? 'Needs Clarification'
                        : 'Unsupported'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-navy-muted">{plan.summary}</p>
              </div>

              {plan.warnings.length > 0 && (
                <div className="space-y-1.5">
                  {plan.warnings.map((w, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                      <p>{w}</p>
                    </div>
                  ))}
                </div>
              )}

              {plan.clarification_questions.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                  <p className="font-semibold">Please clarify:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {plan.clarification_questions.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </div>
              )}

              {plan.steps.length > 0 && (
                <>
                  <ul className="space-y-2">
                    {plan.steps.map((step, index) => {
                      const accepted = Boolean(acceptedSteps[step.step_id]);
                      return (
                        <li
                          key={step.step_id}
                          className={`rounded-md border p-2.5 text-[11px] transition-colors ${
                            accepted
                              ? 'border-brand-border bg-brand-soft/40'
                              : 'border-surface-border bg-surface-muted opacity-70'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <label className="flex cursor-pointer items-center gap-2 font-semibold text-navy">
                              <input
                                type="checkbox"
                                checked={accepted}
                                onChange={() => toggleStep(step.step_id)}
                              />
                              <span>
                                {index + 1}. {OPERATION_LABELS[step.operation]}
                              </span>
                            </label>
                            <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-navy-muted border border-surface-border">
                              {step.target_columns.length > 0
                                ? step.target_columns.join(', ')
                                : 'All columns'}
                            </span>
                          </div>
                          <p className="mt-1 text-navy">{step.explanation}</p>
                          <p className="mt-0.5 text-[10px] text-navy-subtle">
                            Reason: {step.reason}
                          </p>
                          {Object.keys(step.params).length > 0 && (
                            <p className="mt-1 font-mono text-[10px] text-navy-muted">
                              Params: {JSON.stringify(step.params)}
                            </p>
                          )}
                          {step.assumptions.length > 0 && (
                            <p className="mt-1 text-[10px] text-amber-800">
                              Assumptions: {step.assumptions.join(' ')}
                            </p>
                          )}
                          {step.warnings.length > 0 && (
                            <p className="mt-1 text-[10px] text-amber-900">
                              Warning: {step.warnings.join(' ')}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  <button
                    type="button"
                    onClick={() => void handlePreviewAccepted()}
                    disabled={selectedSteps.length === 0 || isPreviewing}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-navy-soft bg-surface px-3 py-2 text-xs font-semibold text-navy transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:border-surface-border disabled:bg-surface-subtle disabled:text-navy-subtle"
                  >
                    {isPreviewing ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        Running Preview...
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        Preview Accepted Steps ({selectedSteps.length})
                      </>
                    )}
                  </button>
                </>
              )}
            </div>
          )}

          {/* Pipeline Before/After Preview & Final Approval */}
          {pipelinePreview && (
            <div className="space-y-3 border-t border-surface-border pt-3">
              <div>
                <p className="text-xs font-semibold text-navy">Final Pipeline Preview</p>
                <p className="mt-0.5 text-[11px] text-navy-muted">{pipelinePreview.summary}</p>
              </div>

              <dl className="grid grid-cols-3 gap-1.5 text-[11px]">
                <div className="rounded-md border border-surface-border bg-surface-muted p-2">
                  <dt className="text-[10px] text-navy-subtle">Cell Edits</dt>
                  <dd className="font-semibold text-navy">{pipelinePreview.changed_cell_count}</dd>
                </div>
                <div className="rounded-md border border-surface-border bg-surface-muted p-2">
                  <dt className="text-[10px] text-navy-subtle">Affected Rows</dt>
                  <dd className="font-semibold text-navy">{pipelinePreview.affected_rows_count}</dd>
                </div>
                <div className="rounded-md border border-surface-border bg-surface-muted p-2">
                  <dt className="text-[10px] text-navy-subtle">Removed Rows</dt>
                  <dd className="font-semibold text-navy">{pipelinePreview.removed_row_count}</dd>
                </div>
              </dl>

              {pipelinePreview.warnings.length > 0 && (
                <div className="space-y-1.5">
                  {pipelinePreview.warnings.map((w, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                      <p>{w}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-1 rounded-md border border-surface-border bg-surface-subtle p-1">
                {(
                  [
                    ['changes', `Changes (${pipelinePreview.changes.length})`],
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
                  {pipelinePreview.changes.length === 0 ? (
                    <p className="rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
                      {pipelinePreview.removed_row_count > 0
                        ? `Duplicate rows removed (${pipelinePreview.removed_row_numbers.join(', ')}). Check the After tab for the exact final output.`
                        : 'No individual cell changes to display.'}
                    </p>
                  ) : (
                    <div className="max-h-56 overflow-auto rounded-md border border-surface-border">
                      <table className="min-w-full border-collapse text-left text-[11px]">
                        <thead className="sticky top-0 z-10 bg-surface-subtle text-navy-subtle">
                          <tr>
                            <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1 font-medium">
                              Cell
                            </th>
                            <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1 font-medium">
                              Before
                            </th>
                            <th className="whitespace-nowrap border-b border-surface-border px-2 py-1 font-medium">
                              After
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-border bg-surface">
                          {pipelinePreview.changes.map((chg, idx) => (
                            <tr key={`${chg.location}-${idx}`}>
                              <td className="whitespace-nowrap border-r border-surface-border px-2 py-1 font-mono text-[10px] text-navy">
                                {chg.location}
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
                </div>
              )}

              {previewTab === 'before' && <DataGridTable values={pipelinePreview.original_values} />}
              {previewTab === 'after' && <DataGridTable values={pipelinePreview.cleaned_values} />}

              <div className="space-y-2 rounded-md border border-surface-border bg-surface-muted p-2.5">
                <label className="flex cursor-pointer items-start gap-2 text-[11px] text-navy">
                  <input
                    type="checkbox"
                    checked={finalApproved}
                    onChange={(e) => setFinalApproved(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I reviewed the final Before/After preview and approve writing this result to a{' '}
                    <strong>new worksheet</strong>.
                  </span>
                </label>

                {pipelinePreview.contains_formulas && (
                  <label className="flex cursor-pointer items-start gap-2 text-[11px] text-amber-900">
                    <input
                      type="checkbox"
                      checked={formulaAcknowledged}
                      onChange={(e) => setFormulaAcknowledged(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I understand that {pipelinePreview.formula_cell_count} formula{' '}
                      {pipelinePreview.formula_cell_count === 1 ? 'cell' : 'cells'} will be written as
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
