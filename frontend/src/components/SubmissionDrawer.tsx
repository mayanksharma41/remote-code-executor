import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../api/client";
import { getSubmissionDetail } from "../api/submissions";
import { languages, type SubmissionDetail, type SubmissionSummary } from "../api/types";
import { useAuth } from "../auth/AuthProvider";

export function SubmissionDrawer({ submission, onClose }: {
  submission: SubmissionSummary;
  onClose: () => void;
}) {
  const { getToken } = useAuth();
  const drawer = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<SubmissionDetail>();
  const [error, setError] = useState<string>();
  const [copyMessage, setCopyMessage] = useState("");

  useEffect(() => {
    if (drawer.current && !drawer.current.open) {
      drawer.current.showModal();
      close.current?.focus();
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        const result = await getSubmissionDetail(submission.id, token, controller.signal);
        if (!controller.signal.aborted) setDetail(result);
      } catch (cause) {
        if (!controller.signal.aborted) setError(errorMessage(cause, "Couldn’t load the submitted code."));
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, getToken, submission.id]);

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopyMessage("Code copied.");
    } catch {
      setCopyMessage("Couldn’t copy automatically. You can select and copy the code directly.");
    }
  }

  return (
    <dialog ref={drawer} className="submission-drawer" aria-labelledby={titleId} onClose={onClose}>
      <div className="submission-drawer-header">
        <div>
          <p>{languages[submission.language]}</p>
          <h2 id={titleId}>{submission.problemTitle}</h2>
        </div>
        <button ref={close} className="button button-outline" type="button"
          onClick={() => drawer.current?.close()}>Close</button>
      </div>
      <div className="submission-drawer-tools">
        <Link className="button button-outline" to={`/problems/${encodeURIComponent(submission.problemId)}`}>Open problem</Link>
        {detail && <button className="button button-primary" type="button" onClick={() => void copyCode(detail.code)}>Copy code</button>}
      </div>
      {error ? (
        <div className="notice history-notice">
          <p role="alert">{error}</p>
          <button className="button button-outline" type="button" onClick={() => {
            close.current?.focus();
            setError(undefined);
            setAttempt((value) => value + 1);
          }}>Try again</button>
        </div>
      ) : detail ? (
        <pre className="submission-source" tabIndex={0} aria-label="Submitted code"><code>{detail.code}</code></pre>
      ) : <p role="status">Loading submitted code…</p>}
      <p className="submission-copy-status" role="status">{copyMessage}</p>
    </dialog>
  );
}
