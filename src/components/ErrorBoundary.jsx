import React from 'react';
import { AlertTriangle, RotateCw, Home } from 'lucide-react';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary] Uncaught render error:', error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    this.setState({ hasError: false, errorMessage: '' });
    window.location.hash = '#/dashboard';
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#111111] text-white flex items-center justify-center p-6">
          <div className="bg-[#161717] border border-[#2a2c2c] rounded-2xl shadow-2xl max-w-md w-full p-7 text-center space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7" />
            </div>

            <div className="space-y-2">
              <h1 className="text-xl font-black font-display uppercase tracking-wider text-white">
                Unexpected Screen Error
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed">
                Something went wrong while rendering this view. Your saved gym data is safe.
              </p>
              {this.state.errorMessage && (
                <div className="mt-2 p-2.5 rounded-xl bg-[#202222] border border-[#2a2c2c] text-xs font-mono text-red-300 break-words">
                  {this.state.errorMessage}
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={this.handleGoHome}
                className="flex items-center gap-2 px-4 py-2.5 bg-[#202222] hover:bg-[#2a2c2c] border border-[#2a2c2c] text-slate-200 rounded-xl text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
              >
                <Home className="w-4 h-4" /> Dashboard
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                className="flex items-center gap-2 px-5 py-2.5 bg-[#CCFF00] hover:bg-[#b8e600] text-black rounded-xl text-xs font-black uppercase tracking-wider transition-colors cursor-pointer"
              >
                <RotateCw className="w-4 h-4" /> Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
