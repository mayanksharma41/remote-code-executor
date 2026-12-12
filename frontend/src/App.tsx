import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { WorkspaceFallback } from "./components/WorkspaceFallback";
import { SubmissionAccessProvider } from "./hooks/SubmissionAccess";
import { useTheme } from "./hooks/useTheme";
import { ProblemListPage } from "./pages/ProblemListPage";
import { SubmissionsPage } from "./pages/SubmissionsPage";

const ProblemWorkspacePage = lazy(async () => {
  try {
    const { ProblemWorkspacePage } = await import("./pages/ProblemWorkspacePage");
    return { default: ProblemWorkspacePage };
  } catch {
    return {
      default: (theme: ReturnType<typeof useTheme>) => (
        <WorkspaceFallback
          {...theme}
          error="Couldn’t load the workspace. Reload the page to try again."
          onRetry={() => window.location.reload()}
          retryLabel="Reload workspace"
        />
      ),
    };
  }
});

export function App() {
  const theme = useTheme();
  return (
    <SubmissionAccessProvider>
      <Routes>
        <Route path="/" element={<ProblemListPage {...theme} />} />
        <Route path="/submissions" element={<SubmissionsPage {...theme} />} />
        <Route path="/problems/:problemId" element={
          <Suspense fallback={<WorkspaceFallback {...theme} />}>
            <ProblemWorkspacePage {...theme} />
          </Suspense>
        } />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </SubmissionAccessProvider>
  );
}
