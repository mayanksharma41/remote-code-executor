import { useEffect, useId, useRef, useState } from "react";
import { useAuth0 } from "@auth0/auth0-react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import type { Theme } from "../hooks/useTheme";

export type ThemeControls = { theme: Theme; toggleTheme: () => void };

const iconPaths = {
  sun: "M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4m0-12.8L17 7M7 17l-1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  moon: "M20.6 15.1A8.8 8.8 0 0 1 8.9 3.4 8.8 8.8 0 1 0 20.6 15.1Z",
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "m6 6 12 12M18 6 6 18",
  chevron: "m7 10 5 5 5-5",
  account: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2",
};

function Icon({ name }: { name: keyof typeof iconPaths }) {
  return (
    <svg className="navbar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  );
}

export function Header({ theme, toggleTheme, beforeRedirect }: ThemeControls & {
  beforeRedirect?: () => boolean;
}) {
  const auth = useAuth();
  const { user } = useAuth0();
  const location = useLocation();
  const catalog = location.pathname === "/";
  const history = location.pathname === "/submissions";
  const [authError, setAuthError] = useState<string>();
  const [redirecting, setRedirecting] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const account = useRef<HTMLDivElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const drawerTrigger = useRef<HTMLButtonElement>(null);
  const drawerId = useId();
  const drawerTitleId = useId();
  const accountId = useId();
  const themeLabel = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  const email = user?.email?.trim();
  const name = user?.name?.trim() || user?.nickname?.trim();
  const initials = name && name !== email
    ? name.split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("").toLocaleUpperCase()
    : undefined;

  useEffect(() => {
    if (!accountOpen) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !account.current?.contains(event.target)) setAccountOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [accountOpen]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    function closeHiddenMenu() {
      if (desktop.matches) drawer.current?.close();
      else setAccountOpen(false);
    }
    desktop.addEventListener("change", closeHiddenMenu);
    return () => desktop.removeEventListener("change", closeHiddenMenu);
  }, []);

  async function onAuth() {
    setAuthError(undefined);
    if (beforeRedirect && !beforeRedirect()) return;
    if (accountOpen) {
      setAccountOpen(false);
      accountTrigger.current?.focus();
    }
    drawer.current?.close();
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

  const profile = (
    <div className="navbar-profile">
      <p>{name || email || "Signed in"}</p>
      {name && email && name !== email && <p>{email}</p>}
    </div>
  );
  const authButton = (
    <button className="button button-outline navbar-auth" type="button" onClick={onAuth}
      disabled={!auth.ready || redirecting}>
      {auth.signedIn ? "Sign out" : "Sign in"}
    </button>
  );

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className={`site-header site-header--${catalog || history ? "catalog" : "workspace"}`}>
        <div className="header-inner">
          <Link className="brand" to="/">
            <span className="brand-mark" aria-hidden="true">OJ</span>
            <span>Online Judge</span>
          </Link>
          <nav className="navbar-desktop-nav" aria-label="Main navigation">
            <Link className="navbar-route" to="/" aria-current={catalog ? "page" : undefined}>Problems</Link>
            {auth.signedIn && (
              <Link className="navbar-route" to="/submissions" aria-current={history ? "page" : undefined}>Submissions</Link>
            )}
          </nav>
          <div className="header-actions">
            <button className="theme-button navbar-icon-button" type="button" title={themeLabel}
              aria-label={themeLabel} onClick={toggleTheme}>
              <Icon name={theme === "dark" ? "sun" : "moon"} />
            </button>
            <div className="navbar-desktop-auth">
              {auth.signedIn ? (
                <div className="navbar-account" ref={account}
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setAccountOpen(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape" || !accountOpen) return;
                    event.stopPropagation();
                    setAccountOpen(false);
                    accountTrigger.current?.focus();
                  }}>
                  <button className="navbar-account-trigger" type="button" ref={accountTrigger}
                    aria-label="Account" aria-expanded={accountOpen} aria-controls={accountId}
                    onClick={() => setAccountOpen((open) => !open)}>
                    <span className="navbar-avatar" aria-hidden="true">{initials || <Icon name="account" />}</span>
                    <Icon name="chevron" />
                  </button>
                  <div className="navbar-account-panel" id={accountId} hidden={!accountOpen}>
                    {profile}
                    <Link className="navbar-route" to="/submissions" aria-current={history ? "page" : undefined}
                      onClick={() => {
                        setAccountOpen(false);
                        if (history) accountTrigger.current?.focus();
                      }}>My Submissions</Link>
                    {authButton}
                  </div>
                </div>
              ) : authButton}
            </div>
            <button className="navbar-mobile-trigger navbar-icon-button" type="button" ref={drawerTrigger}
              aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={drawerOpen} aria-controls={drawerId}
              onClick={() => {
                drawer.current?.showModal();
                setDrawerOpen(true);
              }}>
              <Icon name="menu" />
            </button>
          </div>
        </div>
        <dialog className="navbar-drawer" id={drawerId} ref={drawer} aria-labelledby={drawerTitleId}
          onClose={() => {
            setDrawerOpen(false);
            if (drawerTrigger.current?.getClientRects().length) drawerTrigger.current.focus();
          }}>
          <div className="navbar-drawer-heading">
            <h2 id={drawerTitleId}>Navigation</h2>
            <button className="navbar-icon-button" type="button" aria-label="Close navigation"
              onClick={() => drawer.current?.close()}>
              <Icon name="close" />
            </button>
          </div>
          <nav aria-label="Main navigation">
            <Link className="navbar-route" to="/" aria-current={catalog ? "page" : undefined}
              onClick={() => drawer.current?.close()}>Problems</Link>
            {auth.signedIn && (
              <Link className="navbar-route" to="/submissions" aria-current={history ? "page" : undefined}
                onClick={() => drawer.current?.close()}>Submissions</Link>
            )}
          </nav>
          <div className="navbar-drawer-auth">
            {auth.signedIn && profile}
            {authButton}
          </div>
        </dialog>
      </header>
      {(authError || auth.error) && <p className="header-error" role="alert">{authError ?? auth.error}</p>}
    </>
  );
}
