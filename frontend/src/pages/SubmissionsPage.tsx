import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api/client";
import { listSubmissions } from "../api/submissions";
import { languages, statusLabels, type SubmissionPage, type SubmissionStatus, type SubmissionSummary } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { Header, type ThemeControls } from "../components/Header";
import { RequestAccessLink } from "../components/RequestAccessLink";
import { SubmissionDrawer } from "../components/SubmissionDrawer";
import { useSubmissionAccess } from "../hooks/SubmissionAccess";
import "./submissions.css";

const pageSize = 20;
const refreshInterval = 4_000;
const relativeTime = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "long" });

function formatRelativeTime(date: Date) {
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  if (Math.abs(seconds) < 60) return relativeTime.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return relativeTime.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relativeTime.format(hours, "hour");
  return relativeTime.format(Math.round(hours / 24), "day");
}

function SignInToHistory() {
  const { signIn, error: authError } = useAuth();
  const { pathname, search } = useLocation();
  const started = useRef(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (started.current || authError) return;
    started.current = true;
    void signIn(pathname + search).catch(() => setError("Couldn’t open sign-in. Try again."));
  }, [authError, pathname, search, signIn]);

  return (
    <div className="notice history-notice">
      {error ? <p role="alert">{error}</p> : <p role="status">{authError ? "Sign in to view your submissions." : "Opening sign-in…"}</p>}
      {(error || authError) && (
        <button className="button button-outline" type="button" onClick={() => {
          started.current = true;
          setError(undefined);
          void signIn(pathname + search).catch(() => setError("Couldn’t open sign-in. Try again."));
        }}>Sign in</button>
      )}
    </div>
  );
}

function History({ heading }: { heading: React.RefObject<HTMLHeadingElement | null> }) {
  const { getToken } = useAuth();
  const { state: access } = useSubmissionAccess();
  const [params, setParams] = useSearchParams();
  const requestedStatus = params.get("status") ?? "";
  const status = Object.hasOwn(statusLabels, requestedStatus) ? requestedStatus as SubmissionStatus : "";
  const number = Number(params.get("page") ?? "1");
  const page = Number.isSafeInteger(number * pageSize) && Number.isInteger(number) && number > 0 ? number : 1;
  const query = new URLSearchParams({ limit: String(pageSize), offset: String((page - 1) * pageSize) });
  if (status) query.set("status", status);
  const queryKey = query.toString();
  const [response, setResponse] = useState<{ query: string; data?: SubmissionPage; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<SubmissionSummary>();
  const opener = useRef<HTMLButtonElement | null>(null);
  const current = response?.query === queryKey ? response : undefined;
  const totalPages = Math.max(1, Math.ceil((current?.data?.total ?? 0) / pageSize));
  const correctingPage = current?.data !== undefined && page > totalPages;

  useEffect(() => {
    let timer: number | undefined;
    let request: AbortController | undefined;
    let loaded = false;
    let pending = false;

    async function load() {
      if (request || document.hidden) return;
      const controller = new AbortController();
      request = controller;
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        const data = await listSubmissions(new URLSearchParams(queryKey), token, controller.signal);
        if (controller.signal.aborted) return;
        loaded = true;
        pending = data.submissions.some((row) => !row.isFinal);
        setResponse({ query: queryKey, data });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResponse((previous) => ({
            query: queryKey,
            data: previous?.query === queryKey ? previous.data : undefined,
            error: errorMessage(error, "Couldn’t load submissions."),
          }));
        }
      } finally {
        if (request === controller) {
          request = undefined;
          if (pending && !document.hidden) timer = window.setTimeout(load, refreshInterval);
        }
      }
    }

    function stop() {
      window.clearTimeout(timer);
      request?.abort();
      request = undefined;
    }

    function visibilityChanged() {
      if (document.hidden) stop();
      else if (!loaded || pending) void load();
    }

    document.addEventListener("visibilitychange", visibilityChanged);
    void load();
    return () => {
      document.removeEventListener("visibilitychange", visibilityChanged);
      stop();
    };
  }, [attempt, getToken, queryKey]);

  useEffect(() => {
    if (!correctingPage) return;
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (totalPages === 1) next.delete("page");
      else next.set("page", String(totalPages));
      return next;
    }, { replace: true });
  }, [correctingPage, setParams, totalPages]);

  function selectStatus(nextStatus: SubmissionStatus | "") {
    const next = new URLSearchParams(params);
    if (nextStatus) next.set("status", nextStatus);
    else next.delete("status");
    next.delete("page");
    setParams(next);
  }

  function pageLink(nextPage: number) {
    const next = new URLSearchParams(params);
    if (nextPage === 1) next.delete("page");
    else next.set("page", String(nextPage));
    return { search: next.toString() };
  }

  function openDrawer(row: SubmissionSummary, button: HTMLButtonElement) {
    opener.current = button;
    setSelection(row);
  }

  function closeDrawer() {
    setSelection(undefined);
    if (opener.current?.isConnected) opener.current.focus();
    else heading.current?.focus();
  }

  const rows = current?.data?.submissions;
  return (
    <>
      <div className="history-filters" role="group" aria-label="Filter by status">
        <button type="button" aria-pressed={!status} onClick={() => selectStatus("")}>All statuses</button>
        {(Object.keys(statusLabels) as SubmissionStatus[]).map((value) => (
          <button key={value} type="button" aria-pressed={status === value} onClick={() => selectStatus(value)}>
            {statusLabels[value]}
          </button>
        ))}
      </div>
      {current?.error && (
        <div className="notice history-notice">
          <p role="alert">{current.error}</p>
          <button className="button button-outline" type="button" onClick={() => {
            heading.current?.focus();
            setResponse(undefined);
            setAttempt((value) => value + 1);
          }}>Try again</button>
        </div>
      )}
      {(!current || correctingPage) && (
        <div className="notice history-notice" role="status">Loading submissions…</div>
      )}
      {rows?.length === 0 && !correctingPage && (
        <div className="notice history-notice">
          {!status && current?.data?.total === 0 && (access === "denied" || access === "rejected") ? (
            <p>Code execution is invite-only. <RequestAccessLink /></p>
          ) : <p>{status ? "No submissions match this status." : "No submissions yet"}</p>}
          {status ? (
            <button className="button button-outline" type="button" onClick={() => {
              heading.current?.focus();
              selectStatus("");
            }}>Clear filter</button>
          ) : <Link className="button button-outline" to="/">Browse problems</Link>}
        </div>
      )}
      {!!rows?.length && (
        <div className="history-results">
          <div className="history-columns" aria-hidden="true">
            <span>Status</span><span>Problem</span><span>Language</span><span>Submitted</span>
          </div>
          <ul className="history-list" aria-label="Submissions">
            {rows.map((row) => {
              const label = row.status === "SYSTEM_ERROR" ? "System error, not your code" : statusLabels[row.status];
              const tone = !row.isFinal ? "active" : row.status === "ACCEPTED" ? "success" : "failure";
              const date = new Date(row.createdAt);
              return (
                <li className="history-row" key={row.id} onClick={(event) => {
                  if (!(event.target instanceof Element) || event.target.closest("a, button")) return;
                  const button = event.currentTarget.querySelector("button");
                  if (button) openDrawer(row, button);
                }}>
                  <button className="history-open" type="button" aria-haspopup="dialog"
                    aria-label={`View code for ${row.problemTitle}. ${label}`}
                    onClick={(event) => openDrawer(row, event.currentTarget)}>
                    <span className={`status-badge ${tone}`}>
                      <span className="status-dot" aria-hidden="true" />{label}
                    </span>
                  </button>
                  <Link className="history-problem" to={`/problems/${encodeURIComponent(row.problemId)}`}>{row.problemTitle}</Link>
                  <span className="history-language">{languages[row.language]}</span>
                  <time className="history-time" dateTime={row.createdAt} title={fullTime.format(date)} aria-label={fullTime.format(date)}>
                    {formatRelativeTime(date)}
                  </time>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {totalPages > 1 && !correctingPage && (
        <nav className="pagination" aria-label="Submission pages">
          {page > 1 ? <Link className="button button-outline" to={pageLink(page - 1)}>Previous</Link> : (
            <button className="button button-outline" type="button" disabled>Previous</button>
          )}
          <span aria-live="polite">Page {page} of {totalPages}</span>
          {page < totalPages ? <Link className="button button-outline" to={pageLink(page + 1)}>Next</Link> : (
            <button className="button button-outline" type="button" disabled>Next</button>
          )}
        </nav>
      )}
      {selection && <SubmissionDrawer submission={selection} onClose={closeDrawer} />}
    </>
  );
}

export function SubmissionsPage(theme: ThemeControls) {
  const auth = useAuth();
  const heading = useRef<HTMLHeadingElement>(null);
  let content: ReactNode;
  if (!auth.ready) content = <div className="notice history-notice" role="status">Checking sign-in…</div>;
  else if (!auth.signedIn) content = <SignInToHistory />;
  else content = <History key={auth.owner} heading={heading} />;

  return (
    <>
      <Header {...theme} />
      <main className="history" id="main-content" tabIndex={-1}>
        <h1 ref={heading} tabIndex={-1}>Submissions</h1>
        {content}
      </main>
    </>
  );
}
