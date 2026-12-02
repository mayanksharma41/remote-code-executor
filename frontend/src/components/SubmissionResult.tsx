import { statusLabels, type SubmissionStatus } from "../api/types";

export function SubmissionResult({ status, error, submitting, canRetry, retry }: {
  status?: SubmissionStatus;
  error?: string;
  submitting: boolean;
  canRetry: boolean;
  retry: () => void;
}) {
  const pending = status === "PENDING" || status === "PROCESSING";
  const tone = pending ? "active" : status === "ACCEPTED" ? "success" : "failure";
  return (
    <section className="result-panel" aria-label="Submission result">
      <div className="result-line">
        <h2>Result</h2>
        <div className="result-status" role="status" aria-live="polite">
          {status ? (
            <span className={`status-badge ${tone}`} key={status}>
              <span className="status-dot" aria-hidden="true" />
              {statusLabels[status]}
            </span>
          ) : submitting ? "Submitting…" : "No submission yet"}
        </div>
      </div>
      {error && (
        <div className="result-error">
          <p role="alert">{error}</p>
          {canRetry && <button className="button button-outline" type="button" onClick={retry}>Retry status check</button>}
        </div>
      )}
    </section>
  );
}
