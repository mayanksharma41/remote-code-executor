import { ApiError, request } from "./client";
import type { Problem, ProblemPage } from "./types";

export async function getProblems(params: URLSearchParams, signal: AbortSignal) {
  const page = await request<ProblemPage>(`/problems?${params}`, { signal });
  if (!Number.isSafeInteger(page?.total) || !Array.isArray(page.problems) ||
      page.problems.some((problem) => !Array.isArray(problem?.topics))) {
    throw new ApiError(502, "The backend returned an incompatible problem catalog. Restart the backend, then try again.");
  }
  return page;
}

export function getProblem(id: string, signal: AbortSignal) {
  return request<Problem>(`/problems/${encodeURIComponent(id)}`, { signal });
}
