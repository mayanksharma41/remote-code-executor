import { Auth0Provider, useAuth0, type ICache } from "@auth0/auth0-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

const domain = import.meta.env.VITE_AUTH0_DOMAIN?.trim();
const clientId = import.meta.env.VITE_AUTH0_CLIENT_ID?.trim();
const audience = import.meta.env.VITE_AUTH0_AUDIENCE?.trim();
const sessionHintKey = `online-judge:auth-session:${clientId}`;
const activeSession = "active";

function createDevelopmentCache(): ICache | undefined {
  if (!import.meta.env.DEV || !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) return;

  const prefix = "online-judge:dev-auth-cache:";
  let storage: Storage;
  try {
    storage = window.sessionStorage;
    storage.setItem(prefix, "1");
    storage.removeItem(prefix);
  } catch {
    return;
  }

  return {
    set: (key, entry) => storage.setItem(prefix + key, JSON.stringify(entry)),
    get<T>(key: string) {
      const entry = storage.getItem(prefix + key);
      if (entry === null) return;
      try {
        return JSON.parse(entry) as T;
      } catch {
        storage.removeItem(prefix + key);
      }
    },
    remove: (key) => storage.removeItem(prefix + key),
    allKeys: () => Object.keys(storage).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)),
  };
}

// Localhost can require a fresh consent prompt on each authorization request.
// Keep the SDK's existing session through a reload of the same development tab.
const developmentCache = createDevelopmentCache();

function sessionHint(value?: string | null) {
  try {
    if (value === undefined) return sessionStorage.getItem(sessionHintKey);
    if (value === null) sessionStorage.removeItem(sessionHintKey);
    else sessionStorage.setItem(sessionHintKey, value);
  } catch {
    // Browsers that disable session storage still support normal interactive sign-in.
    return null;
  }
}

function localRoute(value: unknown) {
  return typeof value === "string" && /^\/(?![\/\\])/.test(value) ? value : "/";
}

function logAuthError(stage: string, error: unknown) {
  if (!import.meta.env.DEV) return;
  const code = error && typeof error === "object" && "error" in error ? error.error : undefined;
  const label = typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : "unknown";
  console.warn(`[Auth0] ${stage}: ${label}`);
}

type Auth = {
  ready: boolean;
  signedIn: boolean;
  owner?: string;
  error?: string;
  signIn: (returnTo: string) => Promise<void>;
  signOut: () => Promise<void>;
  getToken: () => Promise<string>;
};

async function missingConfig(): Promise<never> {
  throw new Error("Sign-in requires the Auth0 settings in the frontend configuration.");
}

const AuthContext = createContext<Auth>({
  ready: true,
  signedIn: false,
  signIn: missingConfig,
  signOut: missingConfig,
  getToken: missingConfig,
});

function Session({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated, user, error, loginWithRedirect, logout, getAccessTokenSilently } = useAuth0();
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const [hint, setHint] = useState(() => sessionHint());
  const recoveryStarted = useRef(false);
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  const params = new URLSearchParams(search);
  const isAuthCallback = params.has("state") && (params.has("code") || params.has("error"));
  const shouldRestore = !isLoading && !isAuthenticated && !isAuthCallback && hint === activeSession && !recoveryFailed;
  const failedCallback = !isLoading && !isAuthenticated && isAuthCallback && Boolean(hint?.startsWith("/"));

  useEffect(() => {
    if (error) logAuthError("SDK", error);
  }, [error]);

  useEffect(() => {
    if (isLoading) return;
    if (isAuthenticated) {
      sessionHint(activeSession);
      return;
    }
    if (failedCallback) {
      sessionHint(null);
      setRecoveryFailed(true);
      setHint(null);
      navigate(localRoute(hint), { replace: true });
      return;
    }
    if (!shouldRestore || recoveryStarted.current) return;

    recoveryStarted.current = true;
    const returnTo = pathname + search + hash;
    // A path in storage marks an in-flight recovery and prevents another redirect on callback.
    if (sessionHint(returnTo) === null) {
      setRecoveryFailed(true);
      return;
    }
    void loginWithRedirect({
      appState: { returnTo },
      authorizationParams: { prompt: "none" },
      openUrl: (url) => window.location.replace(url),
    }).catch((error: unknown) => {
      logAuthError("reload recovery", error);
      sessionHint(null);
      setRecoveryFailed(true);
    });
  }, [failedCallback, hash, hint, isAuthenticated, isLoading, loginWithRedirect, navigate, pathname, search, shouldRestore]);

  const getToken = useCallback(async () => {
    const token = await getAccessTokenSilently();
    if (!token) throw new Error("Auth0 did not return an access token.");
    return token;
  }, [getAccessTokenSilently]);
  return (
    <AuthContext.Provider value={{
      ready: !isLoading && !shouldRestore && !failedCallback,
      signedIn: isAuthenticated,
      owner: !isLoading && isAuthenticated && user?.sub ? JSON.stringify([domain, user.sub]) : undefined,
      error: error || recoveryFailed ? "Sign-in could not be completed. Try signing in again." : undefined,
      signIn: (returnTo) => loginWithRedirect({ appState: { returnTo } }),
      signOut: () => {
        sessionHint(null);
        setHint(null);
        return logout({ logoutParams: { returnTo: window.location.origin } });
      },
      getToken,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  if (!domain || !clientId || !audience) return children;

  return (
    <Auth0Provider
      domain={domain}
      clientId={clientId}
      cache={developmentCache}
      authorizationParams={{ redirect_uri: window.location.origin, audience }}
      onRedirectCallback={(state) => {
        navigate(localRoute(state?.returnTo), { replace: true });
      }}
    >
      <Session>{children}</Session>
    </Auth0Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
