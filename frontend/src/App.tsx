import { Navigate, Route, Routes } from "react-router-dom";
import { useTheme } from "./hooks/useTheme";
import { ProblemListPage } from "./pages/ProblemListPage";
import { ProblemWorkspacePage } from "./pages/ProblemWorkspacePage";

export function App() {
  const theme = useTheme();
  return (
    <Routes>
      <Route path="/" element={<ProblemListPage {...theme} />} />
      <Route path="/problems/:problemId" element={<ProblemWorkspacePage {...theme} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
