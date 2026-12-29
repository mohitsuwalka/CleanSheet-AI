import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { analyzeDataset } from '../services/apiClient';
import type { IssueSeverity, IssueType, QualityReport } from '../types/api';
import type { ExcelRangeData } from '../types/excel';

interface QualityReportCardProps {
  rangeData: ExcelRangeData | null;
  datasetKey?: number;
  isExcel?: boolean;
}

const ISSUE_TYPE_LABELS: Record<IssueType, string> = {
  duplicate_row: 'Duplicate Row',
  missing_value: 'Missing Value',
  invalid_email: 'Invalid Email',
  whitespace: 'Whitespace',
  inconsistent_casing: 'Inconsistent Casing',
  empty_row: 'Empty Row',
  empty_column: 'Empty Column',
  inconsistent_type: 'Type Mismatch',
  numeric_as_text: 'Numeric as Text',
};

function getScoreColors(score: number): {
  text: string;
  bar: string;
  badge: string;
} {
  if (score >= 90) {
    return {
      text: 'text-brand',
      bar: 'bg-brand',
      badge: 'border-brand-border bg-brand-soft text-brand',
    };
  }
  if (score >= 75) {
    return {
      text: 'text-emerald-700',
      bar: 'bg-emerald-600',
      badge: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    };
  }
  if (score >= 50) {
    return {
      text: 'text-amber-700',
      bar: 'bg-amber-500',
      badge: 'border-amber-200 bg-amber-50 text-amber-800',
    };
  }
  return {
    text: 'text-red-700',
    bar: 'bg-red-600',
    badge: 'border-red-200 bg-red-50 text-red-700',
  };
}

export function QualityReportCard({
  rangeData,
  datasetKey,
  isExcel = true,
}: QualityReportCardProps) {
  const [report, setReport] = useState<QualityReport | null>(null);
  const [analyzedDatasetKey, setAnalyzedDatasetKey] = useState<number | null>(null);
  const [analyzedRangeRef, setAnalyzedRangeRef] = useState<ExcelRangeData | null>(null);
  const [analyzedAddress, setAnalyzedAddress] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<'all' | IssueSeverity>('all');
  const [showBreakdown, setShowBreakdown] = useState<boolean>(false);

  // Synchronous dataset identity refs + request tracking to eliminate async race windows.
  const latestDatasetRef = useRef<{ rangeData: ExcelRangeData | null; datasetKey?: number }>({
    rangeData,
    datasetKey,
  });
  latestDatasetRef.current = { rangeData, datasetKey };

  const requestIdRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const cancelPendingRequest = () => {
    requestIdRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  };

  // Reset report state and cancel any in-flight analysis whenever dataset identity changes.
  useEffect(() => {
    cancelPendingRequest();
    setReport(null);
    setAnalyzedDatasetKey(null);
    setAnalyzedRangeRef(null);
    setAnalyzedAddress(null);
    setIsAnalyzing(false);
    setError(null);
    setSeverityFilter('all');
    setShowBreakdown(false);
  }, [rangeData, datasetKey]);

  // Cancel any in-flight analysis on unmount.
  useEffect(() => {
    return () => {
      cancelPendingRequest();
    };
  }, []);

  const canAnalyze = Boolean(rangeData && !rangeData.isEmpty);
  const isStale = Boolean(
    report &&
      rangeData &&
      ((datasetKey !== undefined &&
        analyzedDatasetKey !== null &&
        analyzedDatasetKey !== datasetKey) ||
        (analyzedRangeRef !== null && analyzedRangeRef !== rangeData) ||
        (analyzedAddress && analyzedAddress !== rangeData.address))
  );

  const handleAnalyze = async () => {
    if (!rangeData || rangeData.isEmpty) {
      return;
    }

    cancelPendingRequest();
    const requestId = requestIdRef.current;
    const requestRange = rangeData;
    const requestDatasetKey = datasetKey;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const isCurrentRequest = () =>
      requestIdRef.current === requestId &&
      latestDatasetRef.current.rangeData === requestRange &&
      latestDatasetRef.current.datasetKey === requestDatasetKey;

    setIsAnalyzing(true);
    setError(null);
    try {
      const result = await analyzeDataset(
        {
          sheet_name: requestRange.sheetName,
          source_address: requestRange.address,
          values: requestRange.values,
          formulas: requestRange.formulas,
        },
        { signal: controller.signal }
      );
      if (!isCurrentRequest()) {
        return;
      }
      setReport(result);
      setAnalyzedDatasetKey(requestDatasetKey ?? null);
      setAnalyzedRangeRef(requestRange);
      setAnalyzedAddress(requestRange.address);
      setSeverityFilter('all');
    } catch (err) {
      if (!isCurrentRequest() || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setReport(null);
      setAnalyzedDatasetKey(null);
      setAnalyzedRangeRef(null);
      setAnalyzedAddress(null);
      setError(
        err instanceof Error ? err.message : 'Unable to analyze the selected range.'
      );
    } finally {
      if (isCurrentRequest()) {
        abortControllerRef.current = null;
        setIsAnalyzing(false);
      }
    }
  };

  const filteredFindings = report
    ? severityFilter === 'all'
      ? report.findings
      : report.findings.filter((item) => item.severity === severityFilter)
    : [];

  const scoreColors = report ? getScoreColors(report.score) : null;

  return (
    <section
      aria-label="Data quality profiler"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="h-4 w-4 shrink-0 text-navy-muted" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-navy-muted">
            Data Quality Profiler
          </h2>
        </div>
        <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-navy-subtle">
          Read-only
        </span>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-navy-muted">
        Run deterministic checks for duplicates, missing cells, invalid emails, whitespace, empty
        rows/columns, casing, and data types. No AI key required.
      </p>

      <div className="mt-3">
        <button
          type="button"
          onClick={() => void handleAnalyze()}
          disabled={isAnalyzing || !canAnalyze}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-brand bg-surface px-3 py-2 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft disabled:cursor-not-allowed disabled:border-surface-border disabled:bg-surface-subtle disabled:text-navy-subtle"
        >
          {isAnalyzing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Analyzing Data...
            </>
          ) : (
            <>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Analyze Data
            </>
          )}
        </button>
      </div>

      {!rangeData && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
          <p>
            {isExcel ? (
              <>
                Click <strong>Read Selected Range</strong> above first to load worksheet data for
                analysis.
              </>
            ) : (
              'Upload an .xlsx or .csv file, or click Try Sample Dataset, to analyze data quality.'
            )}
          </p>
        </div>
      )}

      {rangeData?.isEmpty && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-surface-border bg-surface-muted p-2.5 text-[11px] text-navy-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
          <p>The loaded range is empty. Select a range containing data to analyze.</p>
        </div>
      )}

      {isStale && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <p>
            A new range (<span className="font-mono">{rangeData?.address}</span>) is loaded. Click{' '}
            <strong>Analyze Data</strong> to refresh this report.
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
            <p className="font-medium">Analysis failed</p>
            <p className="mt-0.5 text-[11px] text-red-800">{error}</p>
          </div>
        </div>
      )}

      {report && scoreColors && !error && (
        <div className="mt-3 space-y-3 border-t border-surface-border pt-3">
          {/* Score Header */}
          <div className="rounded-md border border-surface-border bg-surface-muted p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-medium text-navy-subtle">Data Quality Score</p>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className={`text-2xl font-bold tracking-tight ${scoreColors.text}`}>
                    {report.score}
                  </span>
                  <span className="text-xs text-navy-subtle">/ 100</span>
                </div>
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${scoreColors.badge}`}
              >
                {report.grade}
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-border">
              <div
                className={`h-full transition-all ${scoreColors.bar}`}
                style={{ width: `${Math.max(0, Math.min(100, report.score))}%` }}
              />
            </div>

            <button
              type="button"
              onClick={() => setShowBreakdown((prev) => !prev)}
              className="mt-2 flex w-full items-center justify-between text-[11px] font-medium text-navy-muted hover:text-navy"
            >
              <span>How this score is calculated</span>
              {showBreakdown ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            {showBreakdown && (
              <div className="mt-2 space-y-1.5 border-t border-surface-border pt-2 text-[11px]">
                <p className="leading-relaxed text-navy-subtle">{report.scoring_methodology}</p>
                <ul className="space-y-1">
                  {report.score_breakdown.map((item) => (
                    <li key={item.category} className="flex items-center justify-between gap-2">
                      <span className="text-navy-muted">
                        {item.category} ({item.count})
                      </span>
                      <span className="font-mono text-[10px] text-navy">
                        -{item.penalty} / {item.max_penalty}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Summary Grid */}
          <dl className="grid grid-cols-3 gap-1.5 text-[11px]">
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Rows</dt>
              <dd className="font-semibold text-navy">{report.summary.data_rows}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Columns</dt>
              <dd className="font-semibold text-navy">{report.summary.total_columns}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Cells</dt>
              <dd className="font-semibold text-navy">{report.summary.total_cells_analyzed}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Duplicates</dt>
              <dd className="font-semibold text-navy">{report.summary.duplicate_rows}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Missing</dt>
              <dd className="font-semibold text-navy">{report.summary.missing_cells}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Bad Emails</dt>
              <dd className="font-semibold text-navy">{report.summary.invalid_emails}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Whitespace</dt>
              <dd className="font-semibold text-navy">{report.summary.whitespace_issues}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Casing</dt>
              <dd className="font-semibold text-navy">{report.summary.inconsistent_casing}</dd>
            </div>
            <div className="rounded-md border border-surface-border bg-surface p-2">
              <dt className="text-[10px] text-navy-subtle">Type Warns</dt>
              <dd className="font-semibold text-navy">{report.summary.data_type_warnings}</dd>
            </div>
          </dl>

          <p className="text-[10px] text-navy-subtle">
            {report.summary.has_header
              ? 'First row detected as column headers.'
              : 'No header row detected; using generic column labels.'}{' '}
            Empty rows: {report.summary.empty_rows} &middot; Empty columns:{' '}
            {report.summary.empty_columns}.
          </p>

          {/* Findings */}
          {report.total_findings_count === 0 ? (
            <div className="flex items-center gap-2 rounded-md border border-brand-border bg-brand-soft p-2.5 text-xs text-brand">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>No data quality issues detected in this selection.</span>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold text-navy">
                  Findings ({filteredFindings.length})
                </h3>
                <div className="flex gap-1 rounded-md border border-surface-border bg-surface-subtle p-0.5 text-[10px]">
                  {(
                    [
                      ['all', `All (${report.findings.length})`],
                      ['error', `Issues (${report.summary.definite_issues_total})`],
                      ['warning', `Warnings (${report.summary.potential_issues_total})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSeverityFilter(id)}
                      className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                        severityFilter === id
                          ? 'bg-surface text-navy shadow-sm'
                          : 'text-navy-muted hover:text-navy'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-2 max-h-72 overflow-auto rounded-md border border-surface-border">
                <table className="min-w-full border-collapse text-left text-[11px]">
                  <thead className="sticky top-0 z-10 bg-surface-subtle text-navy-subtle">
                    <tr>
                      <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1.5 font-medium">
                        Type
                      </th>
                      <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1.5 font-medium">
                        Location
                      </th>
                      <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1.5 font-medium">
                        Column
                      </th>
                      <th className="whitespace-nowrap border-b border-r border-surface-border px-2 py-1.5 font-medium">
                        Value
                      </th>
                      <th className="whitespace-nowrap border-b border-surface-border px-2 py-1.5 font-medium">
                        Details &amp; Suggestion
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border bg-surface">
                    {filteredFindings.map((item, idx) => (
                      <tr key={`${item.issue_type}-${item.location}-${idx}`} className="align-top hover:bg-surface-muted">
                        <td className="whitespace-nowrap border-r border-surface-border px-2 py-1.5">
                          <span
                            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                              item.severity === 'error'
                                ? 'border-red-200 bg-red-50 text-red-700'
                                : 'border-amber-200 bg-amber-50 text-amber-800'
                            }`}
                          >
                            {ISSUE_TYPE_LABELS[item.issue_type]}
                          </span>
                        </td>
                        <td className="whitespace-nowrap border-r border-surface-border px-2 py-1.5 font-mono text-[10px] text-navy">
                          {item.location}
                        </td>
                        <td className="whitespace-nowrap border-r border-surface-border px-2 py-1.5 text-navy-muted">
                          {item.column_name ?? '—'}
                        </td>
                        <td className="max-w-[110px] truncate border-r border-surface-border px-2 py-1.5 font-mono text-[10px] text-navy-soft" title={item.original_value}>
                          {item.original_value || '—'}
                        </td>
                        <td className="min-w-[180px] px-2 py-1.5">
                          <p className="text-navy">{item.explanation}</p>
                          <p className="mt-0.5 text-[10px] text-brand">
                            Suggestion: {item.suggested_correction}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {report.findings_truncated && (
                <p className="mt-1.5 text-[10px] text-navy-subtle">
                  Showing first {report.findings.length} of {report.total_findings_count} findings.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
