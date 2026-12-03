import { Auth0Provider, useAuth0 } from "@auth0/auth0-react";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

const domain = import.meta.env.VITE_AUTH0_DOMAIN?.trim();
const clientId = import.meta.env.VITE_AUTH0_CLIENT_ID?.trim();
const audience = import.meta.env.VITE_AUTH0_AUDIENCE?.trim();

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
  const getToken = useCallback(async () => {
    const token = await getAccessTokenSilently();
    if (!token) throw new Error("Auth0 did not return an access token.");
    return token;
  }, [getAccessTokenSilently]);
  return (
    <AuthContext.Provider value={{
      ready: !isLoading,
      signedIn: isAuthenticated,
      owner: !isLoading && isAuthenticated && user?.sub ? JSON.stringify([domain, user.sub]) : undefined,
      error: error ? "Sign-in could not be completed. Try signing in again." : undefined,
      signIn: (returnTo) => loginWithRedirect({ appState: { returnTo } }),
      signOut: () => logout({ logoutParams: { returnTo: window.location.origin } }),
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
      authorizationParams={{ redirect_uri: window.location.origin, audience }}
      onRedirectCallback={(state) => {
        const returnTo: unknown = state?.returnTo;
        const route = typeof returnTo === "string" && /^\/(?![\/\\])/.test(returnTo)
          ? returnTo
          : "/";
        navigate(route, { replace: true });
      }}
    >
      <Session>{children}</Session>
    </Auth0Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
