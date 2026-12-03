import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import type { Theme } from "../hooks/useTheme";

export type ThemeControls = { theme: Theme; toggleTheme: () => void };

export function Header({ theme, toggleTheme, beforeRedirect }: ThemeControls & {
  beforeRedirect?: () => boolean;
}) {
  const auth = useAuth();
  const location = useLocation();
  const [authError, setAuthError] = useState<string>();
  const [redirecting, setRedirecting] = useState(false);
  const themeLabel = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";

  async function onAuth() {
    setAuthError(undefined);
    if (beforeRedirect && !beforeRedirect()) return;
    setRedirecting(true);
    try {
      if (auth.signedIn) await auth.signOut();
      else await auth.signIn(location.pathname + location.search);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Sign-in is currently unavailable.");
    } finally {
      setRedirecting(false);
    }
  }

  return (
    <>
    <a className="skip-link" href="#main-content">Skip to main content</a>
    <header className="site-header">
      <div className="header-inner">
        <Link className="brand" to="/">
          <span className="brand-mark" aria-hidden="true">&gt;_</span>
          Online Judge
        </Link>
        <nav aria-label="Main navigation"><Link to="/">Problems</Link></nav>
        <div className="header-actions">
          <button className="theme-button" type="button" title={themeLabel} aria-label={themeLabel} onClick={toggleTheme}>
            <span key={theme} className={theme === "dark" ? "theme-icon sun" : "theme-icon moon"} aria-hidden="true" />
          </button>
          <button className="button button-outline sign-in" type="button" onClick={onAuth} disabled={!auth.ready || redirecting}>
            {auth.signedIn ? "Sign out" : "Sign in"}
          </button>
        </div>
      </div>
    </header>
    {(authError || auth.error) && <p className="header-error" role="alert">{authError ?? auth.error}</p>}
    </>
  );
}
