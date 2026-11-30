
import { runDockerContainer } from "./docker-runner";

const EXPECTED_OUTPUT = "Docker execution works!";

async function main(): Promise<void> {
  console.log("Starting Docker execution verification...");

  const result = await runDockerContainer({
    image: "python:3.12-slim",
    command: [
      "python",
      "-c",
      'print("Docker execution works!")',
    ],
    timeoutMs: 10_000,
    maxOutputBytes: 64 * 1024,
  });

  console.log("Container exit code:", result.exitCode);
  console.log("Execution time:", `${result.durationMs} ms`);
  console.log("Container stdout:", JSON.stringify(result.stdout));
  console.log("Container stderr:", JSON.stringify(result.stderr));
  console.log("Timed out:", result.timedOut);

  if (result.timedOut) {
    throw new Error("Docker execution exceeded its timeout");
  }

  if (result.exitCode !== 0) {
    throw new Error(
      `Docker container exited with code ${result.exitCode}`,
    );
  }

  if (result.stdout.trim() !== EXPECTED_OUTPUT) {
    throw new Error(
      `Unexpected output. Expected "${EXPECTED_OUTPUT}", ` +
        `received "${result.stdout.trim()}"`,
    );
  }

  console.log("Docker execution verification passed.");
}

await main();
