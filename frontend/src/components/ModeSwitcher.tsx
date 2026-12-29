import { Cpu, KeyRound, ShieldCheck } from 'lucide-react';
import type { AppMode } from '../types/api';

interface ModeSwitcherProps {
  activeMode: AppMode;
  onChangeMode: (mode: AppMode) => void;
  byokConnected: boolean;
}

const MODES: { id: AppMode; label: string; icon: typeof ShieldCheck }[] = [
  { id: 'basic', label: 'Basic Cleaning', icon: ShieldCheck },
  { id: 'byok', label: 'Connect Your AI', icon: KeyRound },
  { id: 'local', label: 'Local AI', icon: Cpu },
];

export function ModeSwitcher({
  activeMode,
  onChangeMode,
  byokConnected,
}: ModeSwitcherProps) {
  return (
    <nav
      aria-label="CleanSheet AI mode"
      className="rounded-lg border border-surface-border bg-surface-subtle p-1"
    >
      <div className="grid grid-cols-3 gap-1">
        {MODES.map((item) => {
          const Icon = item.icon;
          const isActive = activeMode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => onChangeMode(item.id)}
              className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[10px] font-medium transition-colors sm:px-2 sm:text-[11px] ${
                isActive
                  ? 'bg-surface text-navy shadow-sm ring-1 ring-surface-border'
                  : 'text-navy-muted hover:text-navy'
              }`}
            >
              <Icon
                className={`hidden h-3.5 w-3.5 shrink-0 sm:inline ${
                  isActive ? 'text-brand' : 'text-navy-subtle'
                }`}
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">{item.label}</span>
              {item.id === 'byok' && byokConnected && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand"
                  aria-label="Connected"
                />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
