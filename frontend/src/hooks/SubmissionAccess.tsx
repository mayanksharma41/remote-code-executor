import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { request, signInRequired } from "../api/client";
import { useAuth } from "../auth/AuthProvider";

type AccessState = "checking" | "allowed" | "denied" | "rejected" | "sign-in" | "error";

const SubmissionAccess = createContext<{
  state: AccessState | "anonymous";
  refresh: () => void;
  markSubmissionFailure: (state: "rejected" | "sign-in") => void;
}>({
  state: "anonymous",
  refresh: () => {},
  markSubmissionFailure: () => {},
});

export function SubmissionAccessProvider({ children }: { children: ReactNode }) {
  const { ready, signedIn, owner, getToken } = useAuth();
  const account = ready && signedIn ? owner : undefined;
  const active = useRef<AbortController | null>(null);
  const [check, setCheck] = useState<{ account: string; state: AccessState }>();

  const refresh = useCallback(async () => {
    if (!account) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setCheck({ account, state: "checking" });
    try {
      const token = await getToken();
      if (controller.signal.aborted) return;
      const result = await request<{ canSubmit: boolean }>("/me", {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (typeof result?.canSubmit !== "boolean") throw new Error("Invalid submission permission");
      if (!controller.signal.aborted) setCheck({ account, state: result.canSubmit ? "allowed" : "denied" });
    } catch (error) {
      if (!controller.signal.aborted) {
        setCheck({ account, state: signInRequired(error) ? "sign-in" : "error" });
      }
    }
  }, [account, getToken]);

  useEffect(() => {
    if (!account) {
      setCheck(undefined);
      return;
    }
    function onVisibilityChange() {
      if (!document.hidden) void refresh();
    }
    void refresh();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active.current?.abort();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [account, refresh]);

  const state = account && check?.account === account ? check.state
    : !ready || signedIn ? "checking" : "anonymous";

  return (
    <SubmissionAccess.Provider value={{ state, refresh, markSubmissionFailure(state) {
      if (!account) return;
      active.current?.abort();
      setCheck({ account, state });
    } }}>
      {children}
    </SubmissionAccess.Provider>
  );
}

export function useSubmissionAccess() {
  return useContext(SubmissionAccess);
}
