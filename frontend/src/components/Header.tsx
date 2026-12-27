import { TableProperties } from 'lucide-react';

interface HeaderProps {
  backendConnected: boolean;
  isChecking: boolean;
}

export function Header({ backendConnected, isChecking }: HeaderProps) {
  return (
    <header className="sticky top-0 z-10 border-b border-surface-border bg-surface px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand text-white">
            <TableProperties className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight text-navy">
              CleanSheet AI
            </h1>
            <p className="truncate text-[11px] text-navy-subtle">
              Excel Data Quality Add-in
            </p>
          </div>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
            isChecking
              ? 'border-surface-border bg-surface-subtle text-navy-muted'
              : backendConnected
                ? 'border-brand-border bg-brand-soft text-brand'
                : 'border-surface-border bg-surface-subtle text-navy-subtle'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isChecking
                ? 'bg-navy-subtle'
                : backendConnected
                  ? 'bg-brand'
                  : 'bg-slate-400'
            }`}
          />
          {isChecking ? 'Checking' : backendConnected ? 'API Online' : 'API Offline'}
        </span>
      </div>
    </header>
  );
}
