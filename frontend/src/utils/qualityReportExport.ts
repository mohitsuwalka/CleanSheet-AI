import type { QualityComparison } from '../types/api';

export interface SafeOperationSummary {
  order: number;
  label: string;
  /** Safe metadata only (no literal user-entered search/replace/fill values). */
  safeDetail: string;
  changedCells?: number;
  removedRows?: number;
}

export interface QualityReportExportInput {
  generatedAt: string;
  datasetName: string;
  sheetName: string;
  sourceAddress: string;
  rowCount: number;
  columnCount: number;
  changedCellCount: number;
  affectedRowsCount: number;
  removedRowCount: number;
  containsFormulas: boolean;
  formulaCellCount: number;
  warnings: string[];
  operations: SafeOperationSummary[];
  qualityComparison?: QualityComparison | null;
}

const MAX_FILENAME_BASE_LENGTH = 64;

/**
 * Escape all HTML-significant characters so untrusted filenames,
 * sheet names, labels, and warnings can never inject markup or scripts.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Neutralize spreadsheet formula injection in string CSV cells.
 * Inspects both the first character and the first non-whitespace/non-control
 * character so values like " =1+1" or "\t+cmd" cannot become active formulas.
 */
export function neutralizeCsvFormula(value: string): string {
  if (value.length === 0) {
    return value;
  }
  const firstChar = value[0];
  if (
    firstChar === '=' ||
    firstChar === '+' ||
    firstChar === '-' ||
    firstChar === '@' ||
    firstChar === '\t' ||
    firstChar === '\r'
  ) {
    return `'${value}`;
  }
  const trimmedLeading = value.replace(/^[\s\u0000-\u001F\u007F]+/, '');
  if (trimmedLeading.length > 0 && /^[=+\-@]/.test(trimmedLeading)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Format a CSV field with formula-injection neutralization for strings
 * and RFC-4180 quoting. Numeric fields are preserved as plain numbers.
 */
export function formatCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  const safeText = neutralizeCsvFormula(String(value));
  if (/[",\r\n]/.test(safeText)) {
    return `"${safeText.replace(/"/g, '""')}"`;
  }
  return safeText;
}

function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(formatCsvCell).join(',');
}

/**
 * Strip path separators, traversal sequences, control characters, and
 * unsafe filename characters to produce a safe download filename.
 */
export function sanitizeReportFilename(
  datasetName: string,
  extension: 'html' | 'csv'
): string {
  const withoutDirs = datasetName.replace(/^.*[\\/]/, '');
  const withoutExt = withoutDirs.replace(/\.[^.]+$/, '');
  const cleaned = withoutExt
    .replace(/[\u0000-\u001F\u007F<>:"/\\|?*]/g, '_')
    .replace(/\.+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, MAX_FILENAME_BASE_LENGTH);

  const safeBase = cleaned || 'cleansheet_dataset';
  return `${safeBase}_quality_report.${extension}`;
}

function formatScoreText(score: number | null | undefined): string {
  return typeof score === 'number' && Number.isFinite(score) ? score.toFixed(1) : 'N/A';
}

function formatDeltaText(comparison?: QualityComparison | null): string {
  if (!comparison) {
    return 'Unavailable';
  }
  if (comparison.status === 'improved') {
    return `+${comparison.score_delta.toFixed(1)} pts (improved)`;
  }
  if (comparison.status === 'decreased') {
    return `${comparison.score_delta.toFixed(1)} pts (decreased)`;
  }
  return '0.0 pts (unchanged)';
}

/**
 * Build a standalone, print-friendly HTML quality report.
 * Never includes raw spreadsheet rows, email addresses, API keys, or
 * arbitrary user-entered search/replace/fill values.
 */
export function buildHtmlQualityReport(input: QualityReportExportInput): string {
  const qc = input.qualityComparison;
  const generatedDisplay = (() => {
    const dt = new Date(input.generatedAt);
    return Number.isNaN(dt.getTime()) ? input.generatedAt : dt.toUTCString();
  })();

  const scoreSectionHtml = qc
    ? `
      <div class="grid-3">
        <div class="metric">
          <div class="label">Before Score</div>
          <div class="value">${escapeHtml(formatScoreText(qc.before_score))} <span class="muted">/ 100</span></div>
          <div class="sub">${escapeHtml(qc.before_grade)}</div>
        </div>
        <div class="metric">
          <div class="label">After Score</div>
          <div class="value">${escapeHtml(formatScoreText(qc.after_score))} <span class="muted">/ 100</span></div>
          <div class="sub">${escapeHtml(qc.after_grade)}</div>
        </div>
        <div class="metric">
          <div class="label">Score Change</div>
          <div class="value ${
            qc.status === 'improved'
              ? 'text-green'
              : qc.status === 'decreased'
                ? 'text-amber'
                : 'text-muted'
          }">${escapeHtml(formatDeltaText(qc))}</div>
          <div class="sub">Status: ${escapeHtml(qc.status)}</div>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Issue Category</th>
            <th class="num">Before</th>
            <th class="num">After</th>
            <th class="num">Diff</th>
            <th class="num">Status</th>
          </tr>
        </thead>
        <tbody>
          ${qc.category_deltas
            .map(
              (item) => `
            <tr>
              <td>${escapeHtml(item.label)}</td>
              <td class="num">${escapeHtml(item.before_count)}</td>
              <td class="num">${escapeHtml(item.after_count)}</td>
              <td class="num ${
                item.status === 'improved'
                  ? 'text-green'
                  : item.status === 'worse'
                    ? 'text-amber'
                    : 'text-muted'
              }">${escapeHtml(item.delta > 0 ? `+${item.delta}` : item.delta)}</td>
              <td class="num capitalize ${
                item.status === 'improved'
                  ? 'text-green'
                  : item.status === 'worse'
                    ? 'text-amber'
                    : 'text-muted'
              }">${escapeHtml(item.status)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`
    : `<p class="notice">${escapeHtml(
        input.qualityComparison === null
          ? 'Quality score comparison is unavailable because the cleaned dataset has no data rows.'
          : 'Quality score comparison was not included in this preview response.'
      )}</p>`;

  const operationsHtml =
    input.operations.length === 0
      ? '<p class="muted">No cleaning operations recorded.</p>'
      : `<table>
          <thead>
            <tr>
              <th>#</th>
              <th>Operation</th>
              <th>Safe Configuration</th>
              <th class="num">Cell Edits</th>
              <th class="num">Rows Removed</th>
            </tr>
          </thead>
          <tbody>
            ${input.operations
              .map(
                (op) => `
              <tr>
                <td>${escapeHtml(op.order)}</td>
                <td>${escapeHtml(op.label)}</td>
                <td>${escapeHtml(op.safeDetail)}</td>
                <td class="num">${escapeHtml(op.changedCells ?? 'N/A')}</td>
                <td class="num">${escapeHtml(op.removedRows ?? 'N/A')}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>`;

  const warningsHtml =
    input.warnings.length === 0
      ? '<p class="muted">No warnings reported for this cleaning preview.</p>'
      : `<ul class="warnings">${input.warnings
          .map((warning) => `<li>${escapeHtml(warning)}</li>`)
          .join('')}</ul>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CleanSheet AI — Data Quality Report</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.5;
      font-size: 13px;
    }
    .page {
      max-width: 820px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 28px 32px;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 16px;
      margin-bottom: 20px;
    }
    .brand {
      font-size: 18px;
      font-weight: 700;
      color: #0f172a;
      margin: 0;
    }
    .brand span { color: #15803d; }
    .subtitle { margin: 2px 0 0; font-size: 12px; color: #475569; }
    .timestamp { font-size: 11px; color: #64748b; text-align: right; }
    h2 {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #334155;
      margin: 22px 0 10px;
    }
    .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
    .metric {
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 8px;
      padding: 10px 12px;
    }
    .label { font-size: 11px; color: #64748b; }
    .value { font-size: 16px; font-weight: 700; margin-top: 2px; }
    .sub { font-size: 11px; color: #475569; margin-top: 2px; }
    .muted { color: #64748b; font-weight: 400; font-size: 12px; }
    .text-green { color: #15803d; }
    .text-amber { color: #b45309; }
    .text-muted { color: #475569; }
    .capitalize { text-transform: capitalize; }
    table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #e2e8f0;
      font-size: 12px;
    }
    th, td {
      padding: 8px 10px;
      border-bottom: 1px solid #e2e8f0;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 600;
      font-size: 11px;
    }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .notice {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 10px 12px;
      font-size: 12px;
      color: #475569;
    }
    .warnings {
      margin: 0;
      padding-left: 18px;
      color: #92400e;
      font-size: 12px;
    }
    .warnings li { margin-bottom: 4px; }
    footer {
      margin-top: 24px;
      padding-top: 14px;
      border-top: 1px solid #e2e8f0;
      font-size: 11px;
      color: #64748b;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .page { border: none; border-radius: 0; padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <main class="page">
    <header>
      <div>
        <h1 class="brand">CleanSheet <span>AI</span></h1>
        <p class="subtitle">Data Quality &amp; Cleaning Summary Report</p>
      </div>
      <div class="timestamp">
        <div>Generated: ${escapeHtml(generatedDisplay)}</div>
        <div>ISO: ${escapeHtml(input.generatedAt)}</div>
      </div>
    </header>

    <h2>Dataset Context</h2>
    <div class="grid-2">
      <div class="metric">
        <div class="label">Dataset</div>
        <div class="sub" style="font-weight:600;color:#0f172a">${escapeHtml(input.datasetName)}</div>
        <div class="sub">Worksheet: ${escapeHtml(input.sheetName)}</div>
      </div>
      <div class="metric">
        <div class="label">Original Dimensions</div>
        <div class="sub" style="font-weight:600;color:#0f172a">${escapeHtml(input.rowCount)} rows &times; ${escapeHtml(input.columnCount)} columns</div>
        <div class="sub">Range: ${escapeHtml(input.sourceAddress)}</div>
      </div>
    </div>

    <h2>Before &amp; After Data Quality Score</h2>
    ${scoreSectionHtml}

    <h2>Aggregate Cleaning Metrics</h2>
    <div class="grid-3">
      <div class="metric">
        <div class="label">Changed Cells</div>
        <div class="value">${escapeHtml(input.changedCellCount)}</div>
      </div>
      <div class="metric">
        <div class="label">Affected Rows</div>
        <div class="value">${escapeHtml(input.affectedRowsCount)}</div>
      </div>
      <div class="metric">
        <div class="label">Removed Rows</div>
        <div class="value">${escapeHtml(input.removedRowCount)}</div>
      </div>
    </div>

    <h2>Cleaning Operations Performed</h2>
    ${operationsHtml}

    <h2>Warnings &amp; Formula Notes</h2>
    ${
      input.containsFormulas
        ? `<p class="notice" style="color:#92400e;background:#fffbeb;border-color:#fde68a">Source range contains ${escapeHtml(
            input.formulaCellCount
          )} formula ${
            input.formulaCellCount === 1 ? 'cell' : 'cells'
          }. Exported cleaned output contains calculated values, not live formulas.</p>`
        : ''
    }
    ${warningsHtml}

    <footer>
      <p style="margin:0 0 6px"><strong>Scoring Methodology:</strong> Scores start at 100 and subtract capped, rate-based penalties across missing cells, duplicate rows, invalid emails, whitespace issues, empty rows/columns, and potential warnings (inconsistent types, numeric text, casing). Removing rows can shift rate-based penalties slightly even when issue counts decrease.</p>
      <p style="margin:0"><strong>Privacy Note:</strong> This report contains aggregate metadata and safe operation summaries only. No raw spreadsheet rows, email addresses, API keys, credentials, or user-entered search/replace/fill values are included.</p>
    </footer>
  </main>
</body>
</html>`;
}

/**
 * Build a structured, formula-injection-safe CSV quality report.
 * Never includes raw spreadsheet rows, email addresses, API keys, or
 * arbitrary user-entered search/replace/fill values.
 */
export function buildCsvQualityReport(input: QualityReportExportInput): string {
  const rows: string[] = [];
  const qc = input.qualityComparison;

  rows.push(csvRow(['Section', 'Field', 'Value', 'Extra 1', 'Extra 2', 'Extra 3']));
  rows.push(csvRow(['Metadata', 'Report Title', 'CleanSheet AI Data Quality Report', '', '', '']));
  rows.push(csvRow(['Metadata', 'Generated At (ISO)', input.generatedAt, '', '', '']));
  rows.push(csvRow(['Metadata', 'Dataset Name', input.datasetName, '', '', '']));
  rows.push(csvRow(['Metadata', 'Worksheet Name', input.sheetName, '', '', '']));
  rows.push(csvRow(['Metadata', 'Range Address', input.sourceAddress, '', '', '']));
  rows.push(csvRow(['Dimensions', 'Original Rows', input.rowCount, '', '', '']));
  rows.push(csvRow(['Dimensions', 'Original Columns', input.columnCount, '', '', '']));

  if (qc) {
    rows.push(csvRow(['Quality Score', 'Before Score', qc.before_score, qc.before_grade, '', '']));
    rows.push(csvRow(['Quality Score', 'After Score', qc.after_score, qc.after_grade, '', '']));
    rows.push(csvRow(['Quality Score', 'Score Delta', qc.score_delta, qc.status, '', '']));
    for (const cat of qc.category_deltas) {
      rows.push(
        csvRow([
          'Issue Category',
          cat.label,
          cat.before_count,
          cat.after_count,
          cat.delta,
          cat.status,
        ])
      );
    }
  } else {
    rows.push(
      csvRow([
        'Quality Score',
        'Comparison Status',
        input.qualityComparison === null
          ? 'Unavailable (cleaned dataset has no data rows)'
          : 'Not included in preview response',
        '',
        '',
        '',
      ])
    );
  }

  rows.push(csvRow(['Cleaning Metrics', 'Changed Cells', input.changedCellCount, '', '', '']));
  rows.push(csvRow(['Cleaning Metrics', 'Affected Rows', input.affectedRowsCount, '', '', '']));
  rows.push(csvRow(['Cleaning Metrics', 'Removed Rows', input.removedRowCount, '', '', '']));
  rows.push(
    csvRow(['Cleaning Metrics', 'Formula Cells in Source', input.formulaCellCount, '', '', ''])
  );

  for (const op of input.operations) {
    rows.push(
      csvRow([
        'Operation',
        op.order,
        op.label,
        op.safeDetail,
        op.changedCells ?? '',
        op.removedRows ?? '',
      ])
    );
  }

  for (const warning of input.warnings) {
    rows.push(csvRow(['Warning', warning, '', '', '', '']));
  }

  rows.push(
    csvRow([
      'Privacy Note',
      'Contains aggregate metadata and safe operation configuration only; no raw rows, emails, secrets, or user-entered replacement text.',
      '',
      '',
      '',
      '',
    ])
  );

  return rows.join('\r\n');
}
