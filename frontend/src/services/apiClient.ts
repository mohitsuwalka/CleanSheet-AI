import type {
  AIPlanRequest,
  AIPlanResponse,
  AIProvidersResponse,
  AIStatusResponse,
  AITestConnectionResponse,
  AnalyzeRequest,
  ByokCredentials,
  CleanPreviewRequest,
  CleanPreviewResponse,
  HealthResponse,
  ParsedWorkbookResponse,
  PipelinePreviewRequest,
  PipelinePreviewResponse,
  QualityReport,
} from '../types/api';
import type { ExcelCellValue } from '../types/excel';

const RAW_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

function resolveApiBaseUrl(): string {
  // In production builds, require HTTPS whenever an explicit backend URL is configured
  // so BYOK API keys are never transmitted over plaintext HTTP.
  if (import.meta.env.PROD && RAW_API_BASE_URL && !RAW_API_BASE_URL.startsWith('https://')) {
    throw new Error(
      'Insecure backend URL configured for production build. VITE_API_BASE_URL must use https://.'
    );
  }
  return RAW_API_BASE_URL;
}

const API_BASE_URL = resolveApiBaseUrl();

export class ApiClientError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${API_BASE_URL}${path}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    let detail = '';
    try {
      const errBody = (await response.json()) as { detail?: unknown; message?: unknown };
      if (typeof errBody.message === 'string') {
        detail = `: ${errBody.message}`;
      } else if (typeof errBody.detail === 'string') {
        detail = `: ${errBody.detail}`;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new ApiClientError(
      `Backend request failed (${response.status} ${response.statusText})${detail}`,
      response.status
    );
  }

  return (await response.json()) as T;
}

export function getHealthStatus(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/v1/health');
}

export function analyzeDataset(
  payload: AnalyzeRequest,
  options?: { signal?: AbortSignal }
): Promise<QualityReport> {
  return requestJson<QualityReport>('/api/v1/analyze', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal: options?.signal,
  });
}

export function previewCleaning(
  payload: CleanPreviewRequest,
  options?: { signal?: AbortSignal }
): Promise<CleanPreviewResponse> {
  return requestJson<CleanPreviewResponse>('/api/v1/clean/preview', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal: options?.signal,
  });
}

function buildByokHeaders(credentials?: ByokCredentials | null): Record<string, string> {
  if (!credentials) {
    return {};
  }
  const headers: Record<string, string> = {
    'X-AI-Provider': credentials.provider,
  };
  if (credentials.model.trim()) {
    headers['X-AI-Model'] = credentials.model.trim();
  }
  if (credentials.provider !== 'local' && credentials.apiKey.trim()) {
    headers['X-AI-API-Key'] = credentials.apiKey.trim();
  }
  return headers;
}

export function getAIStatus(): Promise<AIStatusResponse> {
  return requestJson<AIStatusResponse>('/api/v1/ai/status');
}

export function getAIProviders(): Promise<AIProvidersResponse> {
  return requestJson<AIProvidersResponse>('/api/v1/ai/providers');
}

export function testAIConnection(
  credentials: ByokCredentials
): Promise<AITestConnectionResponse> {
  return requestJson<AITestConnectionResponse>('/api/v1/ai/test', {
    method: 'POST',
    headers: buildByokHeaders(credentials),
  });
}

export function generateAIPlan(
  payload: AIPlanRequest,
  credentials?: ByokCredentials | null
): Promise<AIPlanResponse> {
  return requestJson<AIPlanResponse>('/api/v1/ai/plan', {
    method: 'POST',
    headers: buildByokHeaders(credentials),
    body: JSON.stringify(payload),
  });
}

export function previewCleaningPipeline(
  payload: PipelinePreviewRequest,
  options?: { signal?: AbortSignal }
): Promise<PipelinePreviewResponse> {
  return requestJson<PipelinePreviewResponse>('/api/v1/clean/pipeline/preview', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal: options?.signal,
  });
}

export async function parseUploadedFile(file: File): Promise<ParsedWorkbookResponse> {
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${API_BASE_URL}/api/v1/files/parse`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: formData,
  });

  if (!response.ok) {
    let detail = '';
    try {
      const errBody = (await response.json()) as { detail?: unknown; message?: unknown };
      if (typeof errBody.message === 'string') {
        detail = `: ${errBody.message}`;
      } else if (typeof errBody.detail === 'string') {
        detail = `: ${errBody.detail}`;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new ApiClientError(
      `Upload failed (${response.status} ${response.statusText})${detail}`,
      response.status
    );
  }

  return (await response.json()) as ParsedWorkbookResponse;
}

export async function exportCleanedWorkbook(params: {
  cleanedValues: ExcelCellValue[][];
  originalFilename: string;
  sheetName?: string;
  originalFile?: File | null;
}): Promise<{ blob: Blob; downloadName: string }> {
  const formData = new FormData();
  formData.append('cleaned_values_json', JSON.stringify(params.cleanedValues));
  formData.append('sheet_name', params.sheetName ?? 'Cleaned Data');
  formData.append('original_filename', params.originalFilename);
  if (params.originalFile && params.originalFile.name.toLowerCase().endsWith('.xlsx')) {
    formData.append('original_file', params.originalFile);
  }

  const response = await fetch(`${API_BASE_URL}/api/v1/files/export`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    let detail = '';
    try {
      const errBody = (await response.json()) as { detail?: unknown; message?: unknown };
      if (typeof errBody.message === 'string') {
        detail = `: ${errBody.message}`;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new ApiClientError(
      `Export failed (${response.status} ${response.statusText})${detail}`,
      response.status
    );
  }

  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const safeBase = params.originalFilename.replace(/\.[^.]+$/, '') || 'workbook';
  const downloadName = match?.[1] ?? `${safeBase}_cleaned.xlsx`;
  const blob = await response.blob();
  return { blob, downloadName };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
