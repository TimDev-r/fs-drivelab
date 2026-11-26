import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      let detail = this.state.error.message;
      try {
        const parsed = JSON.parse(detail) as { error?: string; operationType?: string; path?: string | null };
        if (parsed && parsed.error) {
          detail = `${parsed.operationType ?? 'operation'} on ${parsed.path ?? 'database'}: ${parsed.error}`;
        }
      } catch {
        /* plain error message */
      }
      return (
        <div className="page">
          <div className="card bad">
            <h2>Something went wrong</h2>
            <p className="muted small">{detail}</p>
            <button className="btn primary" onClick={() => this.setState({ error: null })}>
              Try again
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
