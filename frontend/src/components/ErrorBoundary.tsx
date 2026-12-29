import { Component, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Lightweight React Error Boundary for CleanSheet AI.
 * Catches unexpected rendering errors and displays a clean recovery screen
 * without exposing technical exception messages, stack traces, or user data.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-full items-center justify-center bg-surface-muted p-4 text-navy">
          <div
            role="alert"
            className="w-full max-w-md rounded-xl border border-surface-border bg-surface p-6 text-center shadow-sm"
          >
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <h1 className="text-base font-semibold text-navy">Something went wrong</h1>
            <p className="mt-1.5 text-xs leading-relaxed text-navy-muted">
              An unexpected display error occurred. Your recent changes may need to be checked before
              continuing.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reload Page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
