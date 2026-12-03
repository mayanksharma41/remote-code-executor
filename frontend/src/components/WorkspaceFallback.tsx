import { Link } from "react-router-dom";
import { Header, type ThemeControls } from "./Header";

export function WorkspaceFallback({ error, onRetry, retryLabel = "Try again", ...theme }: ThemeControls & {
  error?: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <>
      <Header {...theme} />
      <main id="main-content" className="workspace" tabIndex={-1}>
        <h1 className="workspace-title">Problem workspace</h1>
        <div className="workspace-nav"><Link className="back-link" to="/">← All problems</Link></div>
        {error ? (
          <div className="notice">
            <p role="alert">{error}</p>
            <button className="button button-outline" type="button" onClick={onRetry}>{retryLabel}</button>
          </div>
        ) : (
          <div className="skeleton-panel" role="status" aria-label="Loading problem">
            <span className="skeleton" /><span className="skeleton" /><span className="skeleton" />
          </div>
        )}
      </main>
    </>
  );
}
