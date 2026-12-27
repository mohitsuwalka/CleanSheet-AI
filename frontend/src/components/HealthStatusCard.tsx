import { RefreshCw, Server, CheckCircle2, AlertCircle } from 'lucide-react';
import type { HealthResponse } from '../types/api';

interface HealthStatusCardProps {
  health: HealthResponse | null;
  error: string | null;
  isLoading: boolean;
  onRefresh: () => void;
}

export function HealthStatusCard({
  health,
  error,
  isLoading,
  onRefresh,
}: HealthStatusCardProps) {
  return (
    <section
      aria-label="Backend connection"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-navy-muted" aria-hidden="true" />
          <h2 className="text-xs font-semibold uppercase tracking-wide text-navy-muted">
            Backend Service
          </h2>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="inline-flex items-center gap-1 rounded-md border border-surface-border bg-surface px-2 py-1 text-[11px] font-medium text-navy-soft transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw
            className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Check
        </button>
      </div>

      {health && !error && (
        <div className="mt-3 space-y-2 border-t border-surface-border pt-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-brand">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Connected to {health.service}</span>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
            <div>
              <dt className="text-navy-subtle">Version</dt>
              <dd className="font-medium text-navy">{health.version}</dd>
            </div>
            <div>
              <dt className="text-navy-subtle">Environment</dt>
              <dd className="font-medium text-navy">{health.environment}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-navy-subtle">AI Provider Key</dt>
              <dd className="font-medium text-navy">
                {health.ai_configured ? 'Configured on backend' : 'Not configured yet'}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {error && (
        <div className="mt-3 border-t border-surface-border pt-3">
          <div className="flex items-start gap-2 text-xs text-navy-muted">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="font-medium text-navy">Backend unreachable</p>
              <p className="mt-0.5 text-[11px] text-navy-subtle">{error}</p>
              <p className="mt-1.5 text-[11px] text-navy-subtle">
                Start the FastAPI server on port 8000, then click Check.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
