import { useEffect, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api/client";
import { getProblem } from "../api/problems";
import { isLanguage, languages, type Problem } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { CodeEditor } from "../components/CodeEditor";
import { Header, type ThemeControls } from "../components/Header";
import { ProblemStatement } from "../components/ProblemStatement";
import { SubmissionResult } from "../components/SubmissionResult";
import { useDraft } from "../hooks/useDraft";
import { useSubmission } from "../hooks/useSubmission";

function Workspace({ problem, ...theme }: ThemeControls & { problem: Problem }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const requestedLanguage = params.get("lang");
  const language = isLanguage(requestedLanguage) ? requestedLanguage : "PYTHON";
  const [tab, setTab] = useState<"problem" | "code">("problem");
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string>();
  const draft = useDraft(problem.id, language);
  const auth = useAuth();
  const submission = useSubmission(auth.getToken);

  async function submit() {
    setSignInError(undefined);
    if (auth.signedIn) {
      await submission.submit({ problemId: problem.id, code: draft.code, language });
    } else if (draft.flush()) {
      setSigningIn(true);
      try { await auth.signIn(location.pathname + location.search); }
      catch (error) { setSignInError(error instanceof Error ? error.message : "Couldn’t sign in."); }
      finally { setSigningIn(false); }
    }
  }

  return (
    <>
      <Header {...theme} beforeRedirect={draft.flush} />
      <main className="workspace">
        <div className="workspace-nav">
          <Link className="back-link" to="/">← All problems</Link>
          <div className="mobile-tabs" aria-label="Workspace panels">
            <button type="button" aria-pressed={tab === "problem"} onClick={() => setTab("problem")}>Problem</button>
            <button type="button" aria-pressed={tab === "code"} onClick={() => setTab("code")}>Code</button>
          </div>
        </div>
        <div className={`workspace-grid show-${tab}`}>
          <article className="panel problem-panel" aria-label="Problem">
            <ProblemStatement problem={problem} />
          </article>
          <section className="panel solution-panel" aria-label="Solution">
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
            <div className="submit-toolbar">
              <p>Read from <code>stdin</code> and write to <code>stdout</code>.</p>
              <button className="button button-primary" type="button" onClick={submit} disabled={
                !auth.ready || signingIn || submission.submitting || submission.checking || !draft.code.trim()
              }>{auth.signedIn ? "Submit solution" : "Sign in to submit"} <span aria-hidden="true">↗</span></button>
              {draft.saveError && <p className="toolbar-error" role="alert">Couldn’t save your draft in this browser. Copy your code before leaving.</p>}
              {signInError && <p className="toolbar-error" role="alert">{signInError}</p>}
            </div>
            <SubmissionResult
              status={submission.status}
              submitting={submission.submitting}
              error={submission.error}
              canRetry={Boolean(submission.id) && !submission.checking}
              retry={submission.retry}
            />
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
    <>
      <Header {...theme} />
      <main className="workspace">
        <div className="workspace-nav"><Link className="back-link" to="/">← All problems</Link></div>
        {current?.error ? (
          <div className="notice">
            <p role="alert">{current.error}</p>
            <button className="button button-outline" type="button" onClick={() => {
              setResponse(undefined);
              setAttempt((n) => n + 1);
            }}>Try again</button>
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
