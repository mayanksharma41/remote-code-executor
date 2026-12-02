export const languages = {
  CPP: "C++",
  PYTHON: "Python",
  JAVASCRIPT: "JavaScript",
} as const;

export type Language = keyof typeof languages;

export function isLanguage(value: string | null): value is Language {
  return value !== null && Object.hasOwn(languages, value);
}

export type ProblemSummary = { id: string; title: string };
export type ProblemPage = { problems: ProblemSummary[]; nextOffset: number | null };
export type Problem = ProblemSummary & {
  statement: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  examples: { input: string; expectedOutput: string }[];
};

export const statusLabels = {
  PENDING: "Queued",
  PROCESSING: "Judging",
  ACCEPTED: "Accepted",
  WRONG_ANSWER: "Wrong answer",
  TIME_LIMIT_EXCEEDED: "Time limit exceeded",
  MEMORY_LIMIT_EXCEEDED: "Memory limit exceeded",
  OUTPUT_LIMIT_EXCEEDED: "Output limit exceeded",
  COMPILATION_ERROR: "Compilation error",
  RUNTIME_ERROR: "Runtime error",
  SYSTEM_ERROR: "System error",
} as const;

export type SubmissionStatus = keyof typeof statusLabels;
export type SubmissionResult = {
  submissionId: string;
  problemId: string;
  language: Language;
  status: SubmissionStatus;
  isFinal: boolean;
  createdAt: string;
};
export type SubmissionRequest = { problemId: string; language: Language; code: string };
