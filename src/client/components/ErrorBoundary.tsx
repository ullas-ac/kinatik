import React from 'react';

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Top-level React error boundary preventing uncaught component exceptions from leaving
 * the user on an unrecoverable blank screen.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { error: null };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  public render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--kn-bg)] text-[var(--kn-text)]">
          <div className="max-w-md w-full rounded-2xl gloss-card p-6 flex flex-col gap-3">
            <h1 className="text-[16px] font-semibold">Studio encountered a rendering error</h1>
            <p className="font-mono text-[11px] text-[var(--kn-error)] break-words">
              {this.state.error.message}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                className="px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[12px] font-medium"
              >
                Recover View
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-3.5 py-1.5 rounded-lg gloss-cta text-[12px] font-medium"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
