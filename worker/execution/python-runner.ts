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

const PYTHON_IMAGE = "python:3.12-slim";
const MAX_SOURCE_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 2_000;
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_MEMORY_LIMIT_MB = 128;
export interface PythonTestCaseOptions {
  sourceCode: string;
  input: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  memoryLimitMb?: number;
  maxStdinBytes?: number;

}

/**
 * Executes Python source code against ONE testcase.
 *
 * Each call creates a fresh temporary workspace and Docker container.
 * Testcase input is provided through stdin.
 */
export async function runPythonTestCase(
  options: PythonTestCaseOptions,
): Promise<DockerRunResult> {
  const {
    sourceCode,
    input,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
    maxStdinBytes,
    memoryLimitMb = DEFAULT_MEMORY_LIMIT_MB,
  } = options;

  const sourceBytes = new TextEncoder().encode(sourceCode).byteLength;

  if (sourceBytes > MAX_SOURCE_BYTES) {
    throw new Error(
      `Python source is ${sourceBytes} bytes; the limit is ${MAX_SOURCE_BYTES} bytes.`,
    );
  }

  // mkdtemp creates a unique directory so concurrent executions
  // don't write into the same workspace.
  const workspacePath = await mkdtemp(
    join(tmpdir(), "oj-python-"),
  );

  try {
    // The container runs as UID 10001, not as the host user.
    // These permissions allow it to traverse the directory and
    // read the source file without granting write access.
    await chmod(workspacePath, 0o755);

    const sourcePath = join(workspacePath, "main.py");

    await writeFile(sourcePath, sourceCode, {
      encoding: "utf8",
      mode: 0o644,
      flag: "wx",
    });
    // The worker may run with UMask=0077; set the actual file mode.
    await chmod(sourcePath, 0o644);

    return await runDockerContainer({
  image: PYTHON_IMAGE,
  command: [
    "python",
    "-I",
    "-B",
    "/workspace/main.py",
  ],
  stdin: input,
  workspacePath,
  timeoutMs,
  maxOutputBytes,
  memoryLimitMb,
  ...(maxStdinBytes === undefined
    ? {}
    : { maxStdinBytes }),
 });
  } finally {
    // runDockerContainer completes its container-cleanup attempt
    // before returning, so we can now remove the host workspace.
    await rm(workspacePath, {
      recursive: true,
      force: true,
    });
  }
}
