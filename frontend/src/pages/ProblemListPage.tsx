import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api/client";
import { getProblems } from "../api/problems";
import type { ProblemPage } from "../api/types";
import { Header, type ThemeControls } from "../components/Header";

export function ProblemListPage(theme: ThemeControls) {
  const [params, setParams] = useSearchParams();
  const requestedOffset = Number(params.get("offset") ?? "0");
  const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0 ? requestedOffset : 0;
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ offset: number; page?: ProblemPage; error?: string }>();
  const current = response?.offset === offset ? response : undefined;
  const retry = () => { setResponse(undefined); setAttempt((n) => n + 1); };
  const setOffset = (next: number) => setParams(next > 0 ? { offset: String(next) } : {});

  useEffect(() => {
    const controller = new AbortController();
    void getProblems(offset, controller.signal)
      .then((page) => { if (!controller.signal.aborted) setResponse({ offset, page }); })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setResponse({ offset, error: errorMessage(error, "Couldn’t load problems. Check that the backend is running.") });
        }
      });
    return () => controller.abort();
  }, [offset, attempt]);

  return (
    <>
      <Header {...theme} />
      <main id="main-content" className="catalog" tabIndex={-1}>
        <h1>Problems</h1>
        {current?.error ? (
          <div className="notice">
            <p role="alert">{current.error}</p>
            <button className="button button-outline" type="button" onClick={retry}>Try again</button>
          </div>
        ) : !current?.page ? (
          <div className="catalog-list" role="status" aria-label="Loading problems">
            {[1, 2, 3].map((row) => <div className="skeleton-row" key={row}><span className="skeleton" /></div>)}
          </div>
        ) : (
          <>
            {current.page.problems.length === 0 ? (
              <p className="notice">{offset > 0 ? "No problems on this page." : "No problems available yet."}</p>
            ) : (
              <ul className="catalog-list">
                {current.page.problems.map((problem) => (
                  <li key={problem.id}>
                    <Link to={`/problems/${encodeURIComponent(problem.id)}`}>
                      <span>{problem.title}</span>
                      <span className="row-arrow" aria-hidden="true">↗</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {(offset > 0 || current.page.nextOffset !== null) && (
              <nav className="pagination" aria-label="Problem pages">
                <button className="button button-outline" type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Previous</button>
                <button className="button button-outline" type="button" disabled={current.page.nextOffset === null} onClick={() => {
                  if (current.page?.nextOffset != null) setOffset(current.page.nextOffset);
                }}>Next</button>
              </nav>
            )}
          </>
        )}
      </main>
    </>
  );
}
