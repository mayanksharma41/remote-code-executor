import { request } from "./client";
import type { SubmissionRequest, SubmissionResult } from "./types";

export function createSubmission(body: SubmissionRequest, token: string, signal: AbortSignal) {
  return request<{ submissionId: string; status: "PENDING" }>("/submission", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ problemId: body.problemId, language: body.language, code: body.code }),
    signal,
  });
}

export function getSubmission(id: string, token: string, signal: AbortSignal) {
  return request<SubmissionResult>(`/submission/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
}
