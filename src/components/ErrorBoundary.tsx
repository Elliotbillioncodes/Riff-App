import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Something went wrong.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Uncaught app error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0E0E10] text-[#F4F4F6] flex items-center justify-center px-6">
          <div className="w-full max-w-md bg-[#16161A] border border-white/[0.08] rounded-3xl p-6 text-center space-y-4">
            <div className="font-display text-xl font-bold tracking-tight">Riff</div>
            <p className="text-sm text-[#A1A1AA]">
              We hit an unexpected issue loading your workspace. Reload to pick up right where you left off.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] rounded-xl bg-[#1CB0F6] text-[#0E0E10] font-semibold text-sm hover:bg-[#49C3FF] transition-colors cursor-pointer"
            >
              Reload Riff
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
