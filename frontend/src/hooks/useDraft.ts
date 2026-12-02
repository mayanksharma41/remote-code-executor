import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Language } from "../api/types";

const starters: Record<Language, string> = {
  CPP: "#include <iostream>\n\nint main() {\n    // Read from stdin and write to stdout.\n    return 0;\n}\n",
  PYTHON: "import sys\n\n\ndef main():\n    # Read from stdin and write to stdout.\n    pass\n\n\nif __name__ == \"__main__\":\n    main()\n",
  JAVASCRIPT: 'const fs = require("node:fs");\nconst input = fs.readFileSync(0, "utf8");\n\n// Write your answer to stdout.\n',
};

export function useDraft(problemId: string, language: Language) {
  const key = `rce:draft:${encodeURIComponent(problemId)}:${language}`;
  const initial = useMemo(() => {
    try { return localStorage.getItem(key) ?? starters[language]; }
    catch { return starters[language]; }
  }, [key, language]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState(false);
  const pending = useRef(new Map<string, string>());
  const timer = useRef<number | undefined>(undefined);

  const flush = useCallback((report = true) => {
    window.clearTimeout(timer.current);
    let saved = true;
    for (const [draftKey, code] of pending.current) {
      try {
        localStorage.setItem(draftKey, code);
        pending.current.delete(draftKey);
      } catch {
        saved = false;
      }
    }
    if (report) setSaveError(!saved);
    return saved;
  }, []);

  useEffect(() => {
    const saveOnExit = () => { flush(false); };
    window.addEventListener("pagehide", saveOnExit);
    return () => {
      window.removeEventListener("pagehide", saveOnExit);
      saveOnExit();
    };
  }, [flush]);

  function change(code: string) {
    pending.current.set(key, code);
    setDrafts((previous) => ({ ...previous, [key]: code }));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush(), 250);
  }

  return { code: drafts[key] ?? initial, change, reset: () => change(starters[language]), flush, saveError };
}
