import { Info, FileSpreadsheet } from 'lucide-react';
import type { ExcelHostInfo } from '../types/excel';

interface HostStatusBannerProps {
  hostInfo: ExcelHostInfo;
}

export function HostStatusBanner({ hostInfo }: HostStatusBannerProps) {
  const isExcel = hostInfo.environment === 'excel';

  return (
    <section
      aria-label="Host environment"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-start gap-2.5">
        <div
          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
            isExcel
              ? 'bg-brand-soft text-brand'
              : 'bg-surface-subtle text-navy-muted'
          }`}
        >
          {isExcel ? (
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Info className="h-4 w-4" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-navy">{hostInfo.hostName}</h2>
            {hostInfo.platform && (
              <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-navy-muted">
                {hostInfo.platform}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-navy-muted">
            {hostInfo.note}
          </p>
        </div>
      </div>
    </section>
  );
}
