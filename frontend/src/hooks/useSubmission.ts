import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, errorMessage, signInRequired } from "../api/client";
import { createSubmission, getSubmission } from "../api/submissions";
import type { SubmissionRequest, SubmissionStatus } from "../api/types";

function savedSubmission(key: string | undefined) {
  try { return key ? localStorage.getItem(key) ?? undefined : undefined; }
  catch { return undefined; }
}

export function useSubmission(problemId: string, owner: string | undefined, getToken: () => Promise<string>) {
  const storageKey = owner ? `rce:submission:${JSON.stringify([owner, problemId])}` : undefined;
  const active = useRef<AbortController | null>(null);
  const [result, setResult] = useState<{ key?: string; id?: string; status?: SubmissionStatus; isFinal?: boolean }>({});
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<{ message: string; retryable: boolean }>();

  const poll = useCallback(async (submissionId: string, controller: AbortController) => {
    setChecking(true);
    const { signal } = controller;
    try {
      while (!signal.aborted) {
        const token = await getToken();
        if (signal.aborted) return;
        const next = await getSubmission(submissionId, token, signal);
        if (signal.aborted) return;
        setResult({ key: storageKey, id: submissionId, status: next.status, isFinal: next.isFinal });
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
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiError && error.status === 404) {
        try {
          if (storageKey && savedSubmission(storageKey) === submissionId) localStorage.removeItem(storageKey);
        } catch { /* Storage can be unavailable. */ }
        setResult({ key: storageKey });
        setFailure({ message: "This submission is no longer available.", retryable: false });
      } else {
        setFailure({ message: errorMessage(error, "Couldn’t check the submission status."), retryable: true });
      }
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  }, [getToken, storageKey]);

  const check = useCallback(async (submissionId: string) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setFailure(undefined);
    try { await poll(submissionId, controller); }
    finally { if (active.current === controller) active.current = null; }
  }, [poll]);

  useEffect(() => {
    const id = savedSubmission(storageKey);
    setResult({ key: storageKey, id });
    setSubmitting(false);
    setChecking(false);
    setFailure(undefined);
    if (id) void check(id);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [check, storageKey]);

  const current = result.key === storageKey;
  const id = current ? result.id : undefined;
  const awaitingVerdict = Boolean(id) && result.isFinal !== true;

  async function submit(body: SubmissionRequest) {
    if (active.current || awaitingVerdict) return;
    const controller = new AbortController();
    active.current = controller;
    setSubmitting(true);
    setFailure(undefined);
    try {
      const token = await getToken();
      if (controller.signal.aborted) return;
      const submission = await createSubmission(body, token, controller.signal);
      if (controller.signal.aborted) return;
      if (storageKey) {
        try { localStorage.setItem(storageKey, submission.submissionId); }
        catch { /* The current page can still show this submission. */ }
      }
      setResult({ key: storageKey, id: submission.submissionId, status: submission.status, isFinal: false });
      setSubmitting(false);
      await poll(submission.submissionId, controller);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (signInRequired(error)) return "sign-in";
        if (error instanceof ApiError && error.status === 403 && error.code === "SUBMISSION_ACCESS_REQUIRED") {
          return "rejected";
        }
        setFailure({ message: errorMessage(error, "Couldn’t submit your solution."), retryable: false });
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setSubmitting(false);
      }
    }
  }

  return {
    status: current ? result.status : undefined,
    submitting: current && submitting,
    checking: current && checking,
    error: current ? failure?.message : undefined,
    canRetry: Boolean(id && failure?.retryable && !checking),
    awaitingVerdict,
    submit,
    retry: () => { if (id) void check(id); },
  };
}
