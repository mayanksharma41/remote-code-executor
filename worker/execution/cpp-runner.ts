
import {
  chmod,
  mkdtemp,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  runDockerContainer,
  type DockerRunResult,
} from "./docker-runner";

const GCC_IMAGE = "gcc:12.5.0-bookworm";
const MAX_SOURCE_BYTES = 256 * 1024;
const DEFAULT_COMPILE_TIMEOUT_MS = 10_000;
const DEFAULT_COMPILE_MEMORY_LIMIT_MB = 512;
const DEFAULT_RUNTIME_TIMEOUT_MS = 2_000;
const DEFAULT_RUNTIME_MEMORY_LIMIT_MB = 128;
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;

export interface CppTestCaseInput {
  input: string;
  position?: number;
}

export interface CppTestCaseResult {
  position: number;
  result: DockerRunResult;
}

export interface CppSubmissionResult {
  compilation: DockerRunResult;
  testCases: CppTestCaseResult[];
}

export interface CppSubmissionOptions {
  sourceCode: string;
  testCases: CppTestCaseInput[];
  compileTimeoutMs?: number;
  compileMemoryLimitMb?: number;
  timeoutMs?: number;
  memoryLimitMb?: number;
  maxOutputBytes?: number;
}

/**
 * Compiles C++ once, then runs each testcase in a fresh container.
 *
 * Compilation and runtime have separate resource limits.
 * This runner returns results; the submission processor is responsible
 * for mapping them to verdicts.
 */
export async function runCppSubmission(
  options: CppSubmissionOptions,
): Promise<CppSubmissionResult> {
  const {
    sourceCode,
    testCases,
    compileTimeoutMs = DEFAULT_COMPILE_TIMEOUT_MS,
    compileMemoryLimitMb = DEFAULT_COMPILE_MEMORY_LIMIT_MB,
    timeoutMs = DEFAULT_RUNTIME_TIMEOUT_MS,
    memoryLimitMb = DEFAULT_RUNTIME_MEMORY_LIMIT_MB,
    maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  } = options;

  const sourceBytes = new TextEncoder().encode(sourceCode).byteLength;

  if (sourceBytes > MAX_SOURCE_BYTES) {
    throw new Error(
      `C++ source is ${sourceBytes} bytes; the limit is ${MAX_SOURCE_BYTES} bytes.`,
    );
  }

  if (testCases.length === 0) {
    throw new Error("At least one C++ testcase is required.");
  }

  const workspacePath = await mkdtemp(
    join(tmpdir(), "oj-cpp-"),
  );

  try {
    // The compiler runs as UID 10001 in Docker and needs write
    // permission to create the executable in this directory.
    await chmod(workspacePath, 0o777);

    const sourcePath = join(workspacePath, "main.cpp");
    await writeFile(sourcePath, sourceCode, {
      encoding: "utf8",
      mode: 0o644,
      flag: "wx",
    });
    // The worker may run with UMask=0077; set the actual file mode.
    await chmod(sourcePath, 0o644);

    // Stage 1: compile the submitted source code once.
    const compilation = await runDockerContainer({
      image: GCC_IMAGE,
      command: [
        "g++",
        "-std=c++17",
        "-O2",
        "-pipe",
        "-Wall",
        "-Wextra",
        "-o",
        "/workspace/main",
        "/workspace/main.cpp",
      ],
      workspacePath,
      workspaceReadOnly: false,
      timeoutMs: compileTimeoutMs,
      memoryLimitMb: compileMemoryLimitMb,
      maxOutputBytes,
    });

    // Don't execute code if compilation failed or a resource limit
    // was reached during compilation.
    if (
      compilation.exitCode !== 0 ||
      compilation.timedOut ||
      compilation.outputLimitExceeded ||
      compilation.memoryLimitExceeded
    ) {
      return {
        compilation,
        testCases: [],
      };
    }

    // The compiler creates the executable as UID 10001, which also runs it.
    // The host worker must not chmod a file owned by that container UID.
    // Make the workspace traversable and remove its write permission for others.
    await chmod(workspacePath, 0o755);

    const results: CppTestCaseResult[] = [];

    // entries() gives us the index and testcase together without
    // directly indexing the array, fixing TS18048.
    for (const [index, testCase] of testCases.entries()) {
      const result = await runDockerContainer({
        image: GCC_IMAGE,
        command: ["/workspace/main"],
        stdin: testCase.input,
        workspacePath,
        workspaceReadOnly: true,
        timeoutMs,
        memoryLimitMb,
        maxOutputBytes,
      });

      results.push({
        position: testCase.position ?? index,
        result,
      });

      // Stop on the first runtime or resource-limit failure.
      if (
        result.timedOut ||
        result.outputLimitExceeded ||
        result.memoryLimitExceeded ||
        result.exitCode !== 0
      ) {
        break;
      }
    }

    return {
      compilation,
      testCases: results,
    };
  } finally {
    // Remove source and binary files after container execution finishes.
    await rm(workspacePath, {
      recursive: true,
      force: true,
    });
  }
}
