import { request } from "./client";
import type { Problem, ProblemPage } from "./types";

export function getProblems(offset: number, signal: AbortSignal) {
  return request<ProblemPage>(`/problems?limit=20&offset=${offset}`, { signal });
}

export function getProblem(id: string, signal: AbortSignal) {
  return request<Problem>(`/problems/${encodeURIComponent(id)}`, { signal });
}
