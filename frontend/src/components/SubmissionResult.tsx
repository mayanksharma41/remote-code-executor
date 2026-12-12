import { useRef, type ReactNode } from "react";
import { statusLabels, type SubmissionStatus } from "../api/types";

export function SubmissionResult({ status, error, submitting, checking, canRetry, retry, accessNotice, children }: {
  status?: SubmissionStatus;
  error?: string;
  submitting: boolean;
  checking: boolean;
  canRetry: boolean;
  retry: () => void;
  accessNotice?: ReactNode;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = status === "PENDING" || status === "PROCESSING";
  const tone = pending ? "active" : status === "ACCEPTED" ? "success" : "failure";
  return (
    <section className="result-panel" aria-label="Submission result">
      <div className="result-line">
        <h2 ref={heading} tabIndex={-1}>Result</h2>
        <div className="result-status" role="status" aria-live="polite">
          {submitting ? "Submitting…" : status ? (
            <span className={`status-badge ${tone}`} key={status}>
              <span className="status-dot" aria-hidden="true" />
              {statusLabels[status]}
            </span>
          ) : checking ? "Checking status…" : error ? "Status unavailable" : "No submission yet"}
        </div>
        {children}
      </div>
      {accessNotice}
      {!submitting && !error && status === "WRONG_ANSWER" && (
        <p className="result-guidance">Compare your output with the examples, then check how your solution handles edge cases.</p>
      )}
      {!submitting && !error && status === "SYSTEM_ERROR" && (
        <p className="result-guidance">The judge couldn’t complete this run. Try submitting again in a moment.</p>
      )}
      {error && (
        <div className="result-error">
          <p role="alert">{error}</p>
          {canRetry && (
            <button className="button button-outline" type="button" onClick={() => {
              heading.current?.focus();
              retry();
            }}>Retry Status Check</button>
          )}
        </div>
      )}
    </section>
  );
}
