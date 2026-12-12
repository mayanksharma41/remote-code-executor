import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api/client";
import { getProblems } from "../api/problems";
import { difficulties, topics, type ProblemPage } from "../api/types";
import { Header, type ThemeControls } from "../components/Header";
import { RequestAccessLink } from "../components/RequestAccessLink";
import { useSubmissionAccess } from "../hooks/SubmissionAccess";

const pageSize = 5;

export function ProblemListPage(theme: ThemeControls) {
  const { state: access } = useSubmissionAccess();
  const [params, setParams] = useSearchParams();
  const searchInput = useRef<HTMLInputElement>(null);
  const search = (params.get("q") ?? "").slice(0, 100);
  const searchTerm = search.trim();
  const difficultyValue = params.get("difficulty") ?? "";
  const topicValue = params.get("topic") ?? "";
  const difficulty = Object.hasOwn(difficulties, difficultyValue) ? difficultyValue : "";
  const topic = Object.hasOwn(topics, topicValue) ? topicValue : "";
  const requestedOffset = Number(params.get("offset") ?? "0");
  const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0
    ? Math.floor(requestedOffset / pageSize) * pageSize
    : 0;
  const criteria = new URLSearchParams();
  if (searchTerm) criteria.set("q", searchTerm);
  if (difficulty) criteria.set("difficulty", difficulty);
  if (topic) criteria.set("topic", topic);
  const filterKey = criteria.toString();
  criteria.set("limit", String(pageSize));
  criteria.set("offset", String(offset));
  const requestKey = criteria.toString();
  const hasFilters = Boolean(filterKey);

  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ query: string; filters: string; page?: ProblemPage; error?: string }>();
  const current = response?.query === requestKey ? response : undefined;
  const page = current?.page;
  const lastTotal = response?.filters === filterKey ? response.page?.total : undefined;
  const pageCount = Math.ceil((lastTotal ?? 0) / pageSize);
  const lastOffset = Math.max(0, pageCount - 1) * pageSize;
  const correctingOffset = page !== undefined && offset > lastOffset;

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void getProblems(new URLSearchParams(requestKey), controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setResponse({ query: requestKey, filters: filterKey, page: result });
        })
        .catch((error) => {
          if (!controller.signal.aborted) {
            setResponse({ query: requestKey, filters: filterKey, error: errorMessage(error, "Couldn’t load problems.") });
          }
        });
    }, searchTerm ? 180 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [requestKey, filterKey, searchTerm, attempt]);

  useEffect(() => {
    if (!correctingOffset) return;
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (lastOffset) next.set("offset", String(lastOffset));
      else next.delete("offset");
      return next;
    }, { replace: true });
  }, [correctingOffset, lastOffset, setParams]);

  function setFilter(name: "q" | "difficulty" | "topic", value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete("offset");
    setParams(next, { replace: name === "q" });
  }

  function clearFilters() {
    const next = new URLSearchParams(params);
    for (const name of ["q", "difficulty", "topic", "offset"]) next.delete(name);
    setParams(next);
    searchInput.current?.focus();
  }

  function setOffset(nextOffset: number) {
    const next = new URLSearchParams(params);
    if (nextOffset) next.set("offset", String(nextOffset));
    else next.delete("offset");
    setParams(next);
  }

  return (
    <>
      <Header {...theme} />
      <main id="main-content" className="catalog" tabIndex={-1}>
        <div className="catalog-heading">
          <h1>Problems</h1>
          <p className="catalog-count" role="status" aria-atomic="true">
            {page && !correctingOffset && (page.total === 1 ? "1 problem" : page.total + " problems")}
          </p>
          {(hasFilters || search) && (
            <button className="button button-outline catalog-clear" type="button" onClick={clearFilters}>Clear filters</button>
          )}
        </div>
        {(access === "anonymous" || access === "denied" || access === "rejected") && (
          <p className="catalog-access-notice">Browse problems freely. Code execution is invite-only. <RequestAccessLink /></p>
        )}
        <form className="catalog-filters" role="search" aria-label="Problem catalog" onSubmit={(event) => event.preventDefault()}>
          <label className="catalog-search">
            Search problems
            <input ref={searchInput} type="search" value={search} placeholder="Search by name" maxLength={100}
              onChange={(event) => setFilter("q", event.target.value)} />
          </label>
          <label>
            Difficulty
            <select value={difficulty} onChange={(event) => setFilter("difficulty", event.target.value)}>
              <option value="">All difficulties</option>
              {Object.entries(difficulties).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>
            Topic
            <select value={topic} onChange={(event) => setFilter("topic", event.target.value)}>
              <option value="">All topics</option>
              {Object.entries(topics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </form>
        {current?.error ? (
          <div className="notice">
            <p role="alert">{current.error}</p>
            <button className="button button-outline" type="button" onClick={() => {
              setResponse(undefined);
              setAttempt((value) => value + 1);
            }}>Try again</button>
          </div>
        ) : !page || correctingOffset ? (
          <div className="catalog-list" role="status" aria-label="Loading problems">
            {[1, 2, 3].map((row) => <div className="skeleton-row" key={row}><span className="skeleton" /></div>)}
          </div>
        ) : page.problems.length === 0 ? (
          <div className="notice">
            <p>{hasFilters ? "No problems match your search or filters." : "No problems available yet."}</p>
            {hasFilters && (
              <button className="button button-outline catalog-clear" type="button" onClick={clearFilters}>Clear filters</button>
            )}
          </div>
        ) : (
          <div className="catalog-results">
            <div className="catalog-columns" aria-hidden="true">
              <span>Problem</span>
              <span>Difficulty</span>
              <span>Topics</span>
            </div>
            <ul className="catalog-list">
              {page.problems.map((problem) => (
                <li key={problem.id}>
                  <Link to={`/problems/${encodeURIComponent(problem.id)}`}>
                    <span className="catalog-title">{problem.title}</span>
                    {problem.difficulty && (
                      <span className="catalog-difficulty" data-difficulty={problem.difficulty}>
                        {difficulties[problem.difficulty]}
                      </span>
                    )}
                    {problem.topics.length > 0 && (
                      <span className="catalog-topics">{problem.topics.map((value) => topics[value]).join(" · ")}</span>
                    )}
                    <span className="row-arrow" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {pageCount > 1 && !correctingOffset && (
          <nav className="pagination" aria-label="Problem pages">
            <button className="button button-outline" type="button" aria-disabled={offset === 0}
              onClick={() => { if (offset > 0) setOffset(offset - pageSize); }}>Previous</button>
            <span aria-live="polite">Page {offset / pageSize + 1} of {pageCount}</span>
            <button className="button button-outline" type="button" aria-disabled={offset >= lastOffset}
              onClick={() => { if (offset < lastOffset) setOffset(offset + pageSize); }}>Next</button>
          </nav>
        )}
      </main>
    </>
  );
}
