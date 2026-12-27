import { Cpu, Info, ShieldCheck } from 'lucide-react';

export function LocalAICard() {
  return (
    <section
      aria-label="Local AI mode"
      className="rounded-lg border border-surface-border bg-surface p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-surface-subtle text-navy-muted">
            <Cpu className="h-4 w-4" aria-hidden="true" />
          </div>
          <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-navy-muted">
            Local AI
          </h2>
        </div>
        <span className="shrink-0 rounded-full border border-surface-border bg-surface-subtle px-2.5 py-0.5 text-[10px] font-medium text-navy-subtle">
          Coming Soon
        </span>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-navy">
        Run natural-language cleaning plans directly on your own computer without any paid cloud API
        key or external data transfer.
      </p>

      <div className="mt-3 space-y-2 rounded-md border border-surface-border bg-surface-muted p-3 text-[11px] text-navy-muted">
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-navy-subtle" aria-hidden="true" />
          <p>
            Planned local runtimes: <strong className="text-navy">Ollama</strong> and{' '}
            <strong className="text-navy">LM Studio</strong> (OpenAI-compatible localhost server).
          </p>
        </div>
        <p className="pl-5 text-navy-subtle">
          Local AI is not active in this build. Use <strong>Basic Cleaning</strong> for offline
          deterministic tools or <strong>Connect Your AI</strong> to use your own cloud API key.
        </p>
      </div>

      <div className="mt-3 flex items-center gap-2 rounded-md border border-brand-border bg-brand-soft p-2.5 text-[11px] text-brand">
        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Same strict safety rules will apply: structured JSON only, no arbitrary code execution.
        </span>
      </div>
    </section>
  );
}
