// src/components/ErrorBoundary.jsx

import { Component } from "react";

/**
 * ErrorBoundary — catches render/lifecycle crashes in its subtree so one
 * broken panel (Weather, Toll Calculator, a GPS glitch, etc.) can't take
 * down the whole Trip Dashboard, including Emergency Hub/SOS.
 *
 * Usage:
 *   <ErrorBoundary label="Weather">
 *     <WeatherWidget ... />
 *   </ErrorBoundary>
 *
 * Pass a `resetKey` that changes when the underlying content changes
 * (e.g. the active section id) so switching away from and back to a
 * crashed panel gets a fresh mount instead of staying stuck in the
 * fallback forever.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error(`[ErrorBoundary${this.props.label ? `: ${this.props.label}` : ""}]`, error, info);
  }

  componentDidUpdate(prevProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback || (
          <div
            style={{
              padding: "20px",
              borderRadius: "14px",
              background: "rgba(239,68,68,0.06)",
              border: "1px solid rgba(239,68,68,0.2)",
              textAlign: "center",
              fontFamily: "Quicksand, sans-serif",
            }}
          >
            <div style={{ fontSize: "26px", marginBottom: "8px" }}>⚠️</div>
            <p style={{ color: "#ef4444", fontWeight: "700", fontSize: "13px", margin: "0 0 4px" }}>
              {this.props.label ? `${this.props.label} ran into a problem` : "Something went wrong"}
            </p>
            <p style={{ color: "rgba(255,255,255,0.4)", fontSize: "12px", margin: "0 0 14px" }}>
              The rest of your Trip Dashboard is still working normally.
            </p>
            <button
              onClick={this.handleRetry}
              style={{
                padding: "8px 18px",
                borderRadius: "8px",
                border: "1px solid rgba(239,68,68,0.3)",
                background: "rgba(239,68,68,0.1)",
                color: "#ef4444",
                fontSize: "12px",
                fontWeight: "700",
                cursor: "pointer",
                fontFamily: "Quicksand, sans-serif",
              }}
            >
              🔄 Try Again
            </button>
          </div>
        )
      );
    }

    return this.props.children;
  }
}