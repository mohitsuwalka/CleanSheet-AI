import { Loader2, RefreshCw, TableProperties } from 'lucide-react';

interface HeaderProps {
  backendConnected: boolean;
  isChecking: boolean;
  isWaking: boolean;
  wide?: boolean;
  onRetry: () => void;
}

export function Header({
  backendConnected,
  isChecking,
  isWaking,
  wide = false,
  onRetry,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-20 border-b border-surface-border bg-surface px-4 py-3">
      <div
        className={`flex items-center justify-between gap-3 ${
          wide ? 'mx-auto w-full max-w-6xl' : 'w-full'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand text-white">
            <TableProperties className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight text-navy">
              CleanSheet AI
            </h1>
            <p className="truncate text-[11px] text-navy-subtle">
              {wide
                ? 'Clean, validate & standardize spreadsheets'
                : 'Excel Data Quality Add-in'}
            </p>
          </div>
        </div>

        {isChecking ? (
          <span
            aria-live="polite"
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              isWaking
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-surface-border bg-surface-subtle text-navy-muted'
            }`}
          >
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            {isWaking ? 'Waking up...' : 'Connecting...'}
          </span>
        ) : backendConnected ? (
          <span
            aria-live="polite"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-brand-border bg-brand-soft px-2.5 py-1 text-[11px] font-medium text-brand"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
            API Online
          </span>
        ) : (
          <button
            type="button"
            onClick={onRetry}
            aria-label="Retry backend connection"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-surface-border bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-navy-muted transition-colors hover:border-brand-border hover:bg-brand-soft hover:text-brand"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Offline &middot; Retry
          </button>
        )}
      </div>
    </header>
  );
}
