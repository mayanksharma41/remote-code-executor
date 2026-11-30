
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";

export interface DockerRunOptions {
  image: string;
  command: string[];
  stdin?: string;
  workspacePath?: string;
  workspaceReadOnly?: boolean;
  timeoutMs?: number;
  memoryLimitMb?: number;
  maxOutputBytes?: number;
  maxStdinBytes?: number;
}

export interface DockerRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  signalCode: string | null;
  timedOut: boolean;
  outputLimitExceeded: boolean;
  memoryLimitExceeded: boolean;
  durationMs: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_STARTUP_TIMEOUT_MS = 10_000;
const DEFAULT_MEMORY_LIMIT_MB = 128;
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_MAX_STDIN_BYTES = 1024 * 1024;
const CLEANUP_TIMEOUT_MS = 5_000;

const EXECUTION_START_MARKER = "__OJ_EXECUTION_STARTED__\n";
const EXECUTION_START_MARKER_BYTES = new TextEncoder().encode(
  EXECUTION_START_MARKER,
);

interface OutputCaptureState {
  totalBytes: number;
  outputLimitExceeded: boolean;
  captureFailed: boolean;
  executionStarted: boolean;
  abortController: AbortController;
  markExecutionStarted: () => void;
}

/**
 * Capture output within one shared stdout/stderr byte limit.
 *
 * When detecting the startup marker, buffer stderr's initial bytes
 * until the marker is confirmed. The internal marker is discarded
 * and does not count against the submitted program's output limit.
 */
async function captureStream(
  stream: ReadableStream<Uint8Array>,
  chunks: Uint8Array[],
  maxOutputBytes: number,
  state: OutputCaptureState,
  detectExecutionStart = false,
): Promise<void> {
  const reader = stream.getReader();

  let checkingMarker = detectExecutionStart;
  const markerPrefix: number[] = [];

  function captureBytes(bytes: Uint8Array): void {
    const remainingBytes = Math.max(
      0,
      maxOutputBytes - state.totalBytes,
    );

    const bytesToKeep = Math.min(
      bytes.byteLength,
      remainingBytes,
    );

    if (bytesToKeep > 0) {
      chunks.push(bytes.slice(0, bytesToKeep));
      state.totalBytes += bytesToKeep;
    }

    if (
      bytesToKeep < bytes.byteLength &&
      !state.outputLimitExceeded
    ) {
      state.outputLimitExceeded = true;
      state.abortController.abort();
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      if (!checkingMarker) {
        captureBytes(value);
        continue;
      }

      let index = 0;

      while (
        index < value.byteLength &&
        checkingMarker
      ) {
        const expectedByte =
          EXECUTION_START_MARKER_BYTES[markerPrefix.length];

        if (value[index] === expectedByte) {
         markerPrefix.push(value[index]!);
          index++;

          if (
            markerPrefix.length ===
            EXECUTION_START_MARKER_BYTES.length
          ) {
            checkingMarker = false;
            markerPrefix.length = 0;
            state.markExecutionStarted();
          }
        } else {
          // The initial stderr bytes weren't our marker.
          // Preserve them, because they may contain a Docker error.
          checkingMarker = false;

          const buffered = new Uint8Array(
            markerPrefix.length + value.byteLength - index,
          );

          buffered.set(markerPrefix, 0);
          buffered.set(
            value.subarray(index),
            markerPrefix.length,
          );

          markerPrefix.length = 0;
          captureBytes(buffered);
          index = value.byteLength;
        }
      }

      // The marker may have completed in the middle of this chunk.
      if (!checkingMarker && index < value.byteLength) {
        captureBytes(value.subarray(index));
      }
    }

    // If the stream ended before the complete marker appeared,
    // preserve the bytes as ordinary stderr.
    if (checkingMarker && markerPrefix.length > 0) {
      captureBytes(Uint8Array.from(markerPrefix));
    }
  } catch {
    // Stream closure during an intentional abort is expected.
    if (!state.abortController.signal.aborted) {
      state.captureFailed = true;
      state.abortController.abort();
    }
  } finally {
    reader.releaseLock();
  }
}

function decodeChunks(chunks: Uint8Array[]): string {
  const totalLength = chunks.reduce(
    (total, chunk) => total + chunk.byteLength,
    0,
  );

  const combined = new Uint8Array(totalLength);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(combined);
}

async function inspectMemoryLimitExceeded(
  containerName: string,
): Promise<boolean> {
  try {
    const inspectProcess = Bun.spawn(
      [
        "docker",
        "inspect",
        "--format={{.State.OOMKilled}}",
        containerName,
      ],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const [stdout, stderr, exitCode] = await Promise.all([
      inspectProcess.stdout.text(),
      inspectProcess.stderr.text(),
      inspectProcess.exited,
    ]);

    if (exitCode !== 0) {
      console.warn(
        `Could not inspect container ${containerName}: ${stderr.trim()}`,
      );
      return false;
    }

    return stdout.trim() === "true";
  } catch (error) {
    console.warn(
      `Could not inspect memory status for ${containerName}:`,
      error,
    );
    return false;
  }
}

async function removeContainer(
  containerName: string,
): Promise<void> {
  const abortController = new AbortController();
  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;

  try {
    const cleanupProcess = Bun.spawn(
      ["docker", "rm", "--force", containerName],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        signal: abortController.signal,
        killSignal: "SIGKILL",
      },
    );

    cleanupTimer = setTimeout(() => {
      abortController.abort();
    }, CLEANUP_TIMEOUT_MS);

    const [exitCode, stdout, stderr] = await Promise.all([
      cleanupProcess.exited,
      cleanupProcess.stdout.text(),
      cleanupProcess.stderr.text(),
    ]);

    if (exitCode !== 0) {
      const message = stderr.trim() || stdout.trim();

      if (!/no such container/i.test(message)) {
        console.warn(
          `Docker cleanup for ${containerName} exited with code ${exitCode}: ${message}`,
        );
      }
    }
  } catch (error) {
    console.warn(
      `Could not complete cleanup for ${containerName}:`,
      error,
    );
  } finally {
    if (cleanupTimer !== undefined) {
      clearTimeout(cleanupTimer);
    }
  }
}

export async function runDockerContainer(
  options: DockerRunOptions,
): Promise<DockerRunResult> {
  const {
    image,
    command,
    stdin = "",
    workspacePath,
    workspaceReadOnly = true,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    memoryLimitMb = DEFAULT_MEMORY_LIMIT_MB,
    maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
    maxStdinBytes = DEFAULT_MAX_STDIN_BYTES,
  } = options;

  if (!image.trim()) {
    throw new Error("Docker image must not be empty.");
  }

  if (
    command.length === 0 ||
    command.some((argument) => typeof argument !== "string")
  ) {
    throw new Error(
      "Docker command must be a non-empty string array.",
    );
  }

  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error("timeoutMs must be a positive integer.");
  }

  if (
    !Number.isSafeInteger(memoryLimitMb) ||
    memoryLimitMb < 32 ||
    memoryLimitMb > 16_384
  ) {
    throw new Error(
      "memoryLimitMb must be an integer between 32 and 16384.",
    );
  }

  if (
    !Number.isSafeInteger(maxOutputBytes) ||
    maxOutputBytes <= 0
  ) {
    throw new Error(
      "maxOutputBytes must be a positive integer.",
    );
  }

  if (
    !Number.isSafeInteger(maxStdinBytes) ||
    maxStdinBytes <= 0
  ) {
    throw new Error(
      "maxStdinBytes must be a positive integer.",
    );
  }

  if (
    workspacePath !== undefined &&
    (!isAbsolute(workspacePath) || workspacePath.includes(","))
  ) {
    throw new Error(
      "workspacePath must be an absolute path without commas.",
    );
  }

  if (!workspaceReadOnly && workspacePath === undefined) {
    throw new Error(
      "A workspacePath is required for a writable workspace.",
    );
  }

  const stdinByteLength = new TextEncoder().encode(stdin).byteLength;

  if (stdinByteLength > maxStdinBytes) {
    throw new Error(
      `Input is ${stdinByteLength} bytes, exceeding the ${maxStdinBytes}-byte limit.`,
    );
  }

  const containerName = `oj-runner-${randomUUID()}`;
  const abortController = new AbortController();

  let timedOut = false;
  let startupTimedOut = false;
  let executionStartedAt: number | null = null;

  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

  const stdoutChunks: Uint8Array[] = [];
  const stderrChunks: Uint8Array[] = [];

  const state: OutputCaptureState = {
    totalBytes: 0,
    outputLimitExceeded: false,
    captureFailed: false,
    executionStarted: false,
    abortController,

    markExecutionStarted: () => {
      if (
        state.executionStarted ||
        startupTimedOut ||
        abortController.signal.aborted
      ) {
        return;
      }

      state.executionStarted = true;
      executionStartedAt = Date.now();

      if (startupTimer !== undefined) {
        clearTimeout(startupTimer);
      }

      // Start the actual problem time limit only after the wrapper
      // signals that it is about to execute the submitted command.
      timeoutTimer = setTimeout(() => {
        if (!abortController.signal.aborted) {
          timedOut = true;
          abortController.abort();
        }
      }, timeoutMs);
    },
  };

  try {
    const dockerArgs = [
      "docker",
      "run",
      "--name",
      containerName,
      "--interactive",
      "--pull=never",
      "--cpus=0.5",
      `--memory=${memoryLimitMb}m`,
      `--memory-swap=${memoryLimitMb}m`,
      "--pids-limit=64",
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges:true",
      "--user=10001:10001",
      "--tmpfs",
      "/tmp:rw,exec,nosuid,nodev,size=32m,uid=10001,gid=10001",
      "--workdir=/tmp",
    ];

    if (workspacePath !== undefined) {
      const readOnlyOption = workspaceReadOnly ? ",readonly" : "";

      dockerArgs.push(
        "--mount",
        `type=bind,source=${workspacePath},target=/workspace${readOnlyOption}`,
      );
    }

    dockerArgs.push(
      "--env",
      "PYTHONDONTWRITEBYTECODE=1",
      "--env",
      "PYTHONUNBUFFERED=1",
      "--entrypoint",
      "/bin/sh",
      image,
      "-c",
      'printf "__OJ_EXECUTION_STARTED__\\n" >&2; exec "$@"',
      "oj-runner",
      ...command,
    );

    const dockerProcess = Bun.spawn(dockerArgs, {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      signal: abortController.signal,
      killSignal: "SIGKILL",
    });

    // A broken Docker Engine or a container that never starts must
    // not wait forever just because the execution timer hasn't begun.
    startupTimer = setTimeout(() => {
      if (
        !state.executionStarted &&
        !abortController.signal.aborted
      ) {
        startupTimedOut = true;
        abortController.abort();
      }
    }, DEFAULT_STARTUP_TIMEOUT_MS);

    const stdoutCapture = captureStream(
      dockerProcess.stdout,
      stdoutChunks,
      maxOutputBytes,
      state,
    );

    const stderrCapture = captureStream(
      dockerProcess.stderr,
      stderrChunks,
      maxOutputBytes,
      state,
      true,
    );

    // Send the testcase input, then signal end-of-input.
    try {
      if (dockerProcess.stdin) {
        if (stdin.length > 0) {
          dockerProcess.stdin.write(stdin);
        }

        dockerProcess.stdin.end();
      }
    } catch {
      // The process may already have exited or been terminated.
    }

    const processExitPromise = dockerProcess.exited.then(
      (exitCode) => ({
        exitCode,
        finishedAt: Date.now(),
      }),
    );

    const [processExit] = await Promise.all([
      processExitPromise,
      stdoutCapture,
      stderrCapture,
    ]);

    if (!state.executionStarted) {
      const stderr = decodeChunks(stderrChunks).trim();

      if (startupTimedOut) {
        throw new Error(
          `Docker failed to start the submitted command within ${DEFAULT_STARTUP_TIMEOUT_MS} ms.`,
        );
      }

      throw new Error(
        `Docker exited before the submitted command started. Exit code: ${processExit.exitCode}. ${stderr}`,
      );
    }

    if (state.captureFailed) {
      throw new Error("Failed to capture Docker process output.");
    }

    let memoryLimitExceeded = false;

    if (!timedOut && !state.outputLimitExceeded) {
      memoryLimitExceeded =
        await inspectMemoryLimitExceeded(containerName);
    }

    return {
      stdout: decodeChunks(stdoutChunks),
      stderr: decodeChunks(stderrChunks),
      exitCode: processExit.exitCode,
      signalCode: dockerProcess.signalCode,
      timedOut,
      outputLimitExceeded: state.outputLimitExceeded,
      memoryLimitExceeded,
      durationMs: Math.max(
        0,
        processExit.finishedAt - (executionStartedAt ?? processExit.finishedAt),
      ),
    };
  } finally {
    if (startupTimer !== undefined) {
      clearTimeout(startupTimer);
    }

    if (timeoutTimer !== undefined) {
      clearTimeout(timeoutTimer);
    }

    await removeContainer(containerName);
  }
}
