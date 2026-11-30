
import { describe, expect, test } from "bun:test";

import { runPythonTestCase } from "./python-runner";
import { runJavaScriptTestCase } from "./js-runner";
import { runCppSubmission } from "./cpp-runner";

describe("Online Judge execution runners", () => {
  test(
    "Python executes a program and supplies stdin",
    async () => {
      const result = await runPythonTestCase({
        sourceCode: [
          "import sys",
          "data = list(map(int, sys.stdin.read().split()))",
          "print(sum(data))",
        ].join("\n"),
        input: "10 20 30",
      });

      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim()).toBe("60");
      expect(result.timedOut).toBe(false);
      expect(result.outputLimitExceeded).toBe(false);
      expect(result.memoryLimitExceeded).toBe(false);
    },
    15_000,
  );

  test(
    "JavaScript executes a program and supplies stdin",
    async () => {
      const result = await runJavaScriptTestCase({
        sourceCode: [
          "const fs = require('node:fs');",
          "const data = fs.readFileSync(0, 'utf8')",
          "  .trim().split(/\\s+/).map(Number);",
          "console.log(data.reduce((sum, n) => sum + n, 0));",
        ].join("\n"),
        input: "10 20 30",
      });

      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim()).toBe("60");
      expect(result.timedOut).toBe(false);
      expect(result.outputLimitExceeded).toBe(false);
      expect(result.memoryLimitExceeded).toBe(false);
    },
    15_000,
  );

  test(
    "C++ compiles once and passes both Two Sum test cases",
    async () => {
      const sourceCode = `#include <bits/stdc++.h>
using namespace std;

int main() {
    int n;
    if (!(cin >> n)) return 1;

    vector<int> nums(n);
    for (int i = 0; i < n; i++) cin >> nums[i];

    int target;
    cin >> target;

    unordered_map<int, int> seen;

    for (int i = 0; i < n; i++) {
        int complement = target - nums[i];
        auto it = seen.find(complement);

        if (it != seen.end()) {
            cout << it->second << " " << i << endl;
            return 0;
        }

        seen[nums[i]] = i;
    }

    return 0;
}`;

      const result = await runCppSubmission({
        sourceCode,
        testCases: [
          {
            input: "4 2 7 11 15 9",
            position: 0,
          },
          {
            input: "3 3 2 4 6",
            position: 1,
          },
        ],
        timeoutMs: 2_000,
        memoryLimitMb: 256,
      });

      expect(result.compilation.exitCode).toBe(0);
      expect(result.compilation.timedOut).toBe(false);
      expect(result.testCases).toHaveLength(2);

      expect(
        result.testCases.map((entry) => entry.result.stdout.trim()),
      ).toEqual(["0 1", "1 2"]);

      for (const entry of result.testCases) {
        expect(entry.result.exitCode).toBe(0);
        expect(entry.result.timedOut).toBe(false);
        expect(entry.result.outputLimitExceeded).toBe(false);
        expect(entry.result.memoryLimitExceeded).toBe(false);
      }
    },
    30_000,
  );

  test(
    "Python timeout is detected",
    async () => {
      const result = await runPythonTestCase({
        sourceCode: "import time; time.sleep(5)",
        input: "",
        timeoutMs: 500,
      });

      expect(result.timedOut).toBe(true);
      expect(result.outputLimitExceeded).toBe(false);
    },
    15_000,
  );

  test(
    "JavaScript timeout is detected",
    async () => {
      const result = await runJavaScriptTestCase({
        sourceCode: "setTimeout(() => {}, 5000)",
        input: "",
        timeoutMs: 500,
      });

      expect(result.timedOut).toBe(true);
      expect(result.outputLimitExceeded).toBe(false);
    },
    15_000,
  );

  test(
    "C++ runtime timeout is detected",
    async () => {
      const result = await runCppSubmission({
        sourceCode: "int main() { while (true) {} }",
        testCases: [{ input: "" }],
        timeoutMs: 500,
        memoryLimitMb: 128,
      });

      expect(result.compilation.exitCode).toBe(0);
      expect(result.testCases).toHaveLength(1);
      expect(result.testCases[0]?.result.timedOut).toBe(true);
    },
    30_000,
  );

  test(
    "Python output limit is enforced",
    async () => {
      const result = await runPythonTestCase({
        sourceCode: "print('x' * 100000)",
        input: "",
        maxOutputBytes: 1024,
      });

      expect(result.outputLimitExceeded).toBe(true);
      expect(
        new TextEncoder().encode(result.stdout).byteLength,
      ).toBe(1024);
    },
    15_000,
  );

  test(
    "C++ compilation failure is reported separately",
    async () => {
      const result = await runCppSubmission({
        sourceCode: "int main() { this is invalid C++; }",
        testCases: [{ input: "" }],
      });

      expect(result.compilation.exitCode).not.toBe(0);
      expect(result.testCases).toHaveLength(0);
    },
    30_000,
  );
});
