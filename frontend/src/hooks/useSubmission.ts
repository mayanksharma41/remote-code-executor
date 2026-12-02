import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../api/client";
import { createSubmission, getSubmission } from "../api/submissions";
import type { SubmissionRequest, SubmissionStatus } from "../api/types";

export function useSubmission(getToken: () => Promise<string>) {
  const active = useRef<AbortController | null>(null);
  const [id, setId] = useState<string>();
  const [status, setStatus] = useState<SubmissionStatus>();
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function poll(submissionId: string, controller: AbortController) {
    setChecking(true);
    const { signal } = controller;
    try {
      while (!signal.aborted) {
        const token = await getToken();
        if (signal.aborted) return;
        const next = await getSubmission(submissionId, token, signal);
        if (signal.aborted) return;
        setStatus(next.status);
        if (next.isFinal) return;
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(done, 900);
          function done() {
            window.clearTimeout(timer);
            signal.removeEventListener("abort", done);
            resolve();
          }
          signal.addEventListener("abort", done, { once: true });
        });
      }
    } catch (failure) {
      if (!signal.aborted) setError(errorMessage(failure, "Couldn’t check the submission status."));
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  }

  async function submit(body: SubmissionRequest) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setSubmitting(true);
    setError(undefined);
    setId(undefined);
    setStatus(undefined);
    try {
      const token = await getToken();
      if (controller.signal.aborted) return;
      const submission = await createSubmission(body, token, controller.signal);
      if (controller.signal.aborted) return;
      setId(submission.submissionId);
      setStatus(submission.status);
      setSubmitting(false);
      await poll(submission.submissionId, controller);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(errorMessage(failure, "Couldn’t submit your solution."));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setSubmitting(false);
      }
    }
  }

  async function retry() {
    if (!id || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError(undefined);
    try { await poll(id, controller); }
    finally { if (active.current === controller) active.current = null; }
  }

  return { id, status, submitting, checking, error, submit, retry };
}
