import { ShieldCheck, Sparkles, SlidersHorizontal, History } from 'lucide-react';

const PLANNED_MODULES = [
  {
    title: 'Worksheet & Range Reader',
    description: 'Read selected ranges and worksheet metadata via Office.js.',
    icon: SlidersHorizontal,
  },
  {
    title: 'Quality Profiler & Score',
    description: 'Detect duplicates, missing values, invalid emails, phones, and types.',
    icon: ShieldCheck,
  },
  {
    title: 'Structured AI Cleaning',
    description: 'Convert natural-language prompts into validated JSON operations.',
    icon: Sparkles,
  },
  {
    title: 'Preview, Approval & Undo',
    description: 'Inspect before/after diffs and approve changes before writing to Excel.',
    icon: History,
  },
];

export function FeatureRoadmap() {
  return (
    <section
      aria-label="Planned modules"
      className="rounded-lg border border-surface-border bg-surface p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-navy-muted">
          Planned Modules
        </h2>
        <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-navy-subtle">
          Foundation
        </span>
      </div>

      <ul className="mt-3 divide-y divide-surface-border">
        {PLANNED_MODULES.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.title} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded bg-surface-subtle text-navy-muted">
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-navy">{item.title}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-navy-subtle">
                  {item.description}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
