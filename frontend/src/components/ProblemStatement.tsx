import type { Problem } from "../api/types";

export function ProblemStatement({ problem }: { problem: Problem }) {
  return (
    <section className="problem-content">
      <h1>{problem.title}</h1>
      <p className="limits">
        <span>Time limit <strong>{problem.timeLimitMs} ms</strong></span>
        <span>Memory limit <strong>{problem.memoryLimitMb} MB</strong></span>
      </p>
      <div className="statement-text">{problem.statement}</div>
      {problem.examples.length > 0 && (
        <section className="examples" aria-label="Examples">
          <h2>Examples</h2>
          {problem.examples.map((example, index) => (
            <div className="example" key={index}>
              <div><h3>Input</h3><pre>{example.input}</pre></div>
              <div><h3>Expected output</h3><pre>{example.expectedOutput}</pre></div>
            </div>
          ))}
        </section>
      )}
    </section>
  );
}
