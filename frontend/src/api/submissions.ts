import { request } from "./client";
import type { SubmissionDetail, SubmissionPage, SubmissionRequest, SubmissionResult } from "./types";

export function createSubmission(body: SubmissionRequest, token: string, signal: AbortSignal) {
  return request<{ submissionId: string; status: "PENDING" }>("/submission", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ problemId: body.problemId, language: body.language, code: body.code }),
    signal,
  });
}

export function getSubmission(id: string, token: string, signal: AbortSignal) {
  return request<SubmissionResult>(`/submission/${encodeURIComponent(id)}?view=status`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
}

export function getSubmissionDetail(id: string, token: string, signal: AbortSignal) {
  return request<SubmissionDetail>(`/submission/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
}

export function listSubmissions(query: URLSearchParams, token: string, signal: AbortSignal) {
  return request<SubmissionPage>(`/submission?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
}
