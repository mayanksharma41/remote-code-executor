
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

const NODE_IMAGE = "node:24-bookworm-slim";
const MAX_SOURCE_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 2_000;
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_MEMORY_LIMIT_MB = 128;

export interface JavaScriptTestCaseOptions {
  sourceCode: string;
  input: string;
  timeoutMs?: number;
  memoryLimitMb?: number;
  maxOutputBytes?: number;
  maxStdinBytes?: number;
}

/**
 * Executes submitted JavaScript against ONE testcase.
 *
 * Each invocation creates a temporary source workspace and runs
 * a fresh Docker container. Testcase input is passed through stdin.
 */
export async function runJavaScriptTestCase(
  options: JavaScriptTestCaseOptions,
): Promise<DockerRunResult> {
  const {
    sourceCode,
    input,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    memoryLimitMb = DEFAULT_MEMORY_LIMIT_MB,
    maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
    maxStdinBytes,
  } = options;

  const sourceBytes = new TextEncoder().encode(sourceCode).byteLength;

  if (sourceBytes > MAX_SOURCE_BYTES) {
    throw new Error(
      `JavaScript source is ${sourceBytes} bytes; ` +
        `the limit is ${MAX_SOURCE_BYTES} bytes.`,
    );
  }

  // Create a unique directory so concurrent submissions do not
  // write their source files into the same workspace.
  const workspacePath = await mkdtemp(
    join(tmpdir(), "oj-javascript-"),
  );

  try {
    // The container runs as UID 10001, rather than as the host user.
    // Allow it to traverse this directory and read main.js.
    await chmod(workspacePath, 0o755);

    const sourcePath = join(workspacePath, "main.js");

    await writeFile(sourcePath, sourceCode, {
      encoding: "utf8",
      mode: 0o644,
      flag: "wx",
    });
    // The worker may run with UMask=0077; set the actual file mode.
    await chmod(sourcePath, 0o644);

    return await runDockerContainer({
      image: NODE_IMAGE,
      command: ["node", "/workspace/main.js"],
      stdin: input,
      workspacePath,
      timeoutMs,
      memoryLimitMb,
      maxOutputBytes,
      ...(maxStdinBytes === undefined
        ? {}
        : { maxStdinBytes }),
    });
  } finally {
    // runDockerContainer performs its container-cleanup attempt
    // before returning. Remove the host workspace afterward.
    await rm(workspacePath, {
      recursive: true,
      force: true,
    });
  }
}
