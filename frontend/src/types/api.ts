import type { ExcelCellValue } from './excel';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  ai_configured: boolean;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type IssueType =
  | 'duplicate_row'
  | 'missing_value'
  | 'invalid_email'
  | 'whitespace'
  | 'inconsistent_casing'
  | 'empty_row'
  | 'empty_column'
  | 'inconsistent_type'
  | 'numeric_as_text';

export type IssueSeverity = 'error' | 'warning';

export interface AnalyzeRequest {
  sheet_name?: string | null;
  source_address?: string | null;
  values: ExcelCellValue[][];
  formulas?: ExcelCellValue[][] | null;
  has_header?: boolean | null;
  max_findings?: number;
}

export interface QualityFinding {
  issue_type: IssueType;
  severity: IssueSeverity;
  location: string;
  row_number: number | null;
  column_name: string | null;
  original_value: string;
  explanation: string;
  suggested_correction: string;
}

export interface ScoreBreakdownItem {
  category: string;
  severity: IssueSeverity;
  count: number;
  penalty: number;
  max_penalty: number;
  basis: string;
}

export interface QualitySummary {
  total_rows: number;
  data_rows: number;
  total_columns: number;
  total_cells_analyzed: number;
  has_header: boolean;
  headers: string[];
  duplicate_rows: number;
  missing_cells: number;
  invalid_emails: number;
  whitespace_issues: number;
  inconsistent_casing: number;
  empty_rows: number;
  empty_columns: number;
  data_type_warnings: number;
  numeric_as_text: number;
  definite_issues_total: number;
  potential_issues_total: number;
}

export interface QualityReport {
  score: number;
  grade: 'Excellent' | 'Good' | 'Fair' | 'Needs Attention';
  scoring_methodology: string;
  score_breakdown: ScoreBreakdownItem[];
  summary: QualitySummary;
  findings: QualityFinding[];
  findings_truncated: boolean;
  total_findings_count: number;
}

export type ManualCleanOperationType =
  | 'trim_whitespace'
  | 'remove_duplicates'
  | 'find_replace'
  | 'change_case'
  | 'fill_missing';

export interface CleanPreviewRequest {
  sheet_name?: string | null;
  source_address?: string | null;
  values: ExcelCellValue[][];
  formulas?: ExcelCellValue[][] | null;
  has_header?: boolean | null;
  operation: ManualCleanOperationType;
  column_indices?: number[] | null;
  params?: Record<string, string | number | boolean | null>;
  max_diffs?: number;
}

export interface CellChange {
  location: string;
  row_number: number;
  column_name: string;
  before: string;
  after: string;
}

export interface CleanPreviewResponse {
  operation: ManualCleanOperationType;
  summary: string;
  has_header: boolean;
  headers: string[];
  original_values: ExcelCellValue[][];
  cleaned_values: ExcelCellValue[][];
  changed_cell_count: number;
  affected_rows_count: number;
  removed_row_count: number;
  removed_row_numbers: number[];
  contains_formulas: boolean;
  formula_cell_count: number;
  warnings: string[];
  changes: CellChange[];
  changes_truncated: boolean;
  total_changes_count: number;
}

export type AppMode = 'basic' | 'byok' | 'local';

export type ProviderId = 'openai' | 'gemini' | 'anthropic' | 'local';

export type AIPlanStatus = 'ready' | 'clarification_needed' | 'unsupported';

export interface ByokCredentials {
  provider: ProviderId;
  model: string;
  apiKey: string;
}

export interface ProviderCatalogItem {
  id: ProviderId;
  name: string;
  default_model: string;
  suggested_models: string[];
  requires_api_key: boolean;
  status: 'available' | 'coming_soon';
  billing_note: string;
}

export interface AIProvidersResponse {
  providers: ProviderCatalogItem[];
  server_fallback_enabled: boolean;
  privacy_notice: string;
}

export interface AITestConnectionResponse {
  ok: boolean;
  provider: string;
  model: string;
  message: string;
}

export interface AIStatusResponse {
  configured: boolean;
  provider: string;
  model: string;
  message: string;
  privacy_notice: string;
  byok_supported?: boolean;
  server_fallback_enabled?: boolean;
}

export interface AIPlanRequest {
  prompt: string;
  headers: string[];
  sample_rows: ExcelCellValue[][];
  row_count: number;
  column_count: number;
  has_header: boolean;
  privacy_consent: boolean;
}

export interface AIPlannedStep {
  step_id: string;
  operation: ManualCleanOperationType;
  target_columns: string[];
  column_indices: number[] | null;
  params: Record<string, string | number | boolean | null>;
  explanation: string;
  reason: string;
  warnings: string[];
  assumptions: string[];
}

export interface AIPlanResponse {
  status: AIPlanStatus;
  summary: string;
  steps: AIPlannedStep[];
  warnings: string[];
  clarification_questions: string[];
  provider: string;
  model: string;
}

export interface PipelineStepInput {
  step_id: string;
  operation: ManualCleanOperationType;
  column_indices: number[] | null;
  params: Record<string, string | number | boolean | null>;
}

export interface PipelinePreviewRequest {
  sheet_name?: string | null;
  source_address?: string | null;
  values: ExcelCellValue[][];
  formulas?: ExcelCellValue[][] | null;
  has_header?: boolean | null;
  steps: PipelineStepInput[];
  max_diffs?: number;
}

export interface PipelineStepSummary {
  step_id: string;
  operation: ManualCleanOperationType;
  summary: string;
  changed_cell_count: number;
  removed_row_count: number;
  warnings: string[];
}

export interface QualityCategoryDelta {
  category: string;
  label: string;
  before_count: number;
  after_count: number;
  delta: number;
  status: 'improved' | 'unchanged' | 'worse';
}

export interface QualityComparison {
  before_score: number;
  after_score: number;
  score_delta: number;
  before_grade: 'Excellent' | 'Good' | 'Fair' | 'Needs Attention';
  after_grade: 'Excellent' | 'Good' | 'Fair' | 'Needs Attention';
  status: 'improved' | 'unchanged' | 'decreased';
  category_deltas: QualityCategoryDelta[];
}

export interface PipelinePreviewResponse {
  summary: string;
  has_header: boolean;
  headers: string[];
  original_values: ExcelCellValue[][];
  cleaned_values: ExcelCellValue[][];
  step_summaries: PipelineStepSummary[];
  changed_cell_count: number;
  affected_rows_count: number;
  removed_row_count: number;
  removed_row_numbers: number[];
  contains_formulas: boolean;
  formula_cell_count: number;
  warnings: string[];
  changes: CellChange[];
  changes_truncated: boolean;
  total_changes_count: number;
  quality_comparison?: QualityComparison | null;
}

export interface ParsedSheetData {
  name: string;
  address: string;
  row_count: number;
  column_count: number;
  values: ExcelCellValue[][];
  text: string[][];
  formulas: ExcelCellValue[][];
  number_format: string[][];
  non_empty_cell_count: number;
  is_empty: boolean;
  contains_formulas: boolean;
  formula_cell_count: number;
}

export interface ParsedWorkbookResponse {
  file_name: string;
  file_type: 'xlsx' | 'csv';
  sheet_names: string[];
  sheets: ParsedSheetData[];
}
