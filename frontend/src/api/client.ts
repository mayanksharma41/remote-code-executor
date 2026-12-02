const apiBase = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}/api${path}`, options);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = typeof body?.error === "string"
      ? body.error
      : `Request failed (HTTP ${response.status}).`;
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<T>;
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}
