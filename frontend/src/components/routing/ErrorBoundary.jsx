import { Component } from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * Section-level error boundary. Wrap major page regions so a render error in one
 * area does not blank the whole application shell. Provides a retry that remounts
 * the subtree via the `key` reset pattern.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.error('ErrorBoundary caught an error:', error, info);
    }
  }

  handleRetry = () => this.setState({ hasError: false, error: null });

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback(this.state.error, this.handleRetry);
      }
      return (
        <div className="card border-danger m-3">
          <div className="card-body text-center py-5">
            <AlertTriangle size={40} className="text-danger mb-3" aria-hidden="true" />
            <h2 className="h5 fw-semibold mb-2">Something went wrong</h2>
            <p className="text-muted mb-4">
              {this.state.error?.message || 'An unexpected error occurred while rendering this section.'}
            </p>
            <button type="button" className="btn btn-outline-primary" onClick={this.handleRetry}>
              Try again
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
