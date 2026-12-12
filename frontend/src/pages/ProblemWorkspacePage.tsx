import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api/client";
import { getProblem } from "../api/problems";
import { isLanguage, languages, type Problem } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { CodeEditor } from "../components/CodeEditor";
import { Header, type ThemeControls } from "../components/Header";
import { ProblemStatement } from "../components/ProblemStatement";
import { RequestAccessLink } from "../components/RequestAccessLink";
import { SubmissionResult } from "../components/SubmissionResult";
import { WorkspaceFallback } from "../components/WorkspaceFallback";
import { useDraft } from "../hooks/useDraft";
import { useSubmission } from "../hooks/useSubmission";
import { useSubmissionAccess } from "../hooks/SubmissionAccess";

function Workspace({ problem, ...theme }: ThemeControls & { problem: Problem }) {
  const controls = useRef<HTMLDivElement>(null);
  const panels = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const requestedLanguage = params.get("lang");
  const language = isLanguage(requestedLanguage) ? requestedLanguage : "PYTHON";
  const tab = params.get("pane") === "code" ? "code" : "problem";
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string>();
  const draft = useDraft(problem.id, language);
  const auth = useAuth();
  const access = useSubmissionAccess();
  const submission = useSubmission(problem.id, auth.owner, auth.getToken);
  const needsSignIn = access.state === "anonymous" || access.state === "sign-in";
  const submitLabel = signingIn ? "Opening sign-in…"
    : needsSignIn ? (auth.signedIn ? "Sign in again" : "Sign in")
    : submission.submitting ? "Submitting…"
    : submission.checking ? "Checking status…"
    : submission.awaitingVerdict ? "Awaiting verdict"
    : "Submit solution";

  let accessNotice;
  if (access.state === "anonymous" || access.state === "denied") {
    accessNotice = (
      <div className="result-guidance">
        <p><strong>Code execution is invite-only.</strong></p>
        <p>{access.state === "anonymous"
          ? "You can write solutions freely. If you have been invited, sign in to submit."
          : "You can continue writing solutions. Request access to execute your code and receive verdicts."}</p>
        <RequestAccessLink />
      </div>
    );
  } else if (access.state === "rejected") {
    accessNotice = (
      <div className="result-guidance">
        <p role="alert"><strong>Submission access required.</strong> Nothing was submitted. Code execution is invite-only.</p>
        <RequestAccessLink />
      </div>
    );
  } else if (access.state === "error") {
    accessNotice = (
      <div className="result-error">
        <p role="alert">Couldn’t check submission access. You can keep writing while you try again.</p>
        <button className="button button-outline" type="button" onClick={() => {
          heading.current?.focus();
          access.refresh();
        }}>Retry access check</button>
      </div>
    );
  } else if (access.state === "sign-in") {
    accessNotice = <p className="result-guidance" role="alert">Sign in again to check your submission access.</p>;
  } else if (access.state === "checking") {
    accessNotice = <p className="result-guidance" role="status">{auth.ready ? "Checking submission access…" : "Checking sign-in…"}</p>;
  }

  useEffect(() => {
    const bar = controls.current;
    const grid = panels.current;
    if (!bar || !grid) return;

    function revealFocus() {
      const focused = document.activeElement;
      if (!bar || !grid || !(focused instanceof HTMLElement) || !grid.contains(focused)) return;
      if (getComputedStyle(bar).position !== "sticky") return;

      const target = focused.closest(".code-editor") ?? focused;
      const barBounds = bar.getBoundingClientRect();
      const bounds = target.getBoundingClientRect();
      if (bounds.top < barBounds.bottom + 8 && bounds.bottom > barBounds.top) {
        window.scrollBy({ top: bounds.top - barBounds.bottom - 8, behavior: "instant" });
      }
    }

    grid.addEventListener("focusin", revealFocus);
    const observer = new ResizeObserver(revealFocus);
    observer.observe(bar);
    return () => {
      grid.removeEventListener("focusin", revealFocus);
      observer.disconnect();
    };
  }, []);

  function setTab(pane: "problem" | "code") {
    if (pane === tab) return;
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("pane", pane);
      return next;
    }, { replace: true });
  }

  async function submit() {
    setSignInError(undefined);
    if (access.state === "allowed") {
      const failure = await submission.submit({ problemId: problem.id, code: draft.code, language });
      if (failure) access.markSubmissionFailure(failure);
    } else if (needsSignIn && draft.flush()) {
      setSigningIn(true);
      try { await auth.signIn(location.pathname + location.search); }
      catch (error) { setSignInError(error instanceof Error ? error.message : "Couldn’t sign in."); }
      finally { setSigningIn(false); }
    }
  }

  return (
    <>
      <Header {...theme} beforeRedirect={draft.flush} />
      <main id="main-content" className={`workspace show-${tab}`} tabIndex={-1}>
        <h1 className="workspace-title" ref={heading} tabIndex={-1}>{problem.title}</h1>
        <div className="workspace-controls" ref={controls}>
          <div className="workspace-nav">
            <Link className="back-link" to="/">← All problems</Link>
            <div className="mobile-tabs" role="group" aria-label="Workspace panels">
              <button type="button" aria-controls="workspace-problem" aria-pressed={tab === "problem"} onClick={() => setTab("problem")}>Problem</button>
              <button type="button" aria-controls="workspace-code" aria-pressed={tab === "code"} onClick={() => setTab("code")}>Code</button>
            </div>
          </div>
          <SubmissionResult {...submission} accessNotice={accessNotice}>
            <button className="button button-primary submit-action" type="button" onClick={submit} disabled={
              !auth.ready || signingIn || (!needsSignIn && (
                access.state !== "allowed" || submission.submitting || submission.checking ||
                submission.awaitingVerdict || !draft.code.trim()
              ))
            }>{submitLabel}</button>
          </SubmissionResult>
          {draft.saveError && <p className="workspace-error" role="alert">Couldn’t save your draft in this browser. Copy your code before leaving.</p>}
          {signInError && <p className="workspace-error" role="alert">{signInError}</p>}
        </div>
        <div className="workspace-grid" ref={panels}>
          <article id="workspace-problem" className="panel problem-panel" aria-label="Problem">
            <ProblemStatement problem={problem} />
          </article>
          <section id="workspace-code" className="panel solution-panel" aria-label="Solution">
            <div className="editor-toolbar">
              <label className="language-control">
                Language
                <select value={language} onChange={(event) => {
                  const selected = event.currentTarget.value;
                  setParams((previous) => {
                    const next = new URLSearchParams(previous);
                    next.set("lang", selected);
                    return next;
                  }, { replace: true });
                }}>
                  {Object.entries(languages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <button className="text-button" type="button" onClick={() => {
                if (window.confirm("Reset this language’s draft to the starter code?")) draft.reset();
              }}>Reset draft</button>
            </div>
            <CodeEditor key={language} language={language} code={draft.code} theme={theme.theme} onChange={draft.change} />
            <div className="editor-instructions">
              <p>Read from <code>stdin</code> and write to <code>stdout</code>.</p>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}

export function ProblemWorkspacePage(theme: ThemeControls) {
  const { problemId } = useParams();
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ id: string; problem?: Problem; error?: string }>();
  const current = response?.id === problemId ? response : undefined;
  useEffect(() => {
    if (!problemId) return;
    const controller = new AbortController();
    void getProblem(problemId, controller.signal)
      .then((problem) => { if (!controller.signal.aborted) setResponse({ id: problemId, problem }); })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setResponse({ id: problemId, error: errorMessage(error, "Couldn’t load this problem.") });
        }
      });
    return () => controller.abort();
  }, [problemId, attempt]);

  if (current?.problem) return <Workspace key={current.problem.id} problem={current.problem} {...theme} />;
  return (
    <WorkspaceFallback {...theme} error={current?.error} onRetry={() => {
      setResponse(undefined);
      setAttempt((n) => n + 1);
    }} />
  );
}
