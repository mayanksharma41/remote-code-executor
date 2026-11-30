import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export type VerifySubmissionOwner = (token: string) => Promise<string>;

export function createAuth0Verifier(issuer: string | undefined, audience: string | undefined) {
  if (!issuer || !audience?.trim()) {
    throw new Error("AUTH0_ISSUER_URL and AUTH0_AUDIENCE are required");
  }
  const url = new URL(issuer);
  if (
    url.protocol !== "https:" || issuer !== `${url.origin}/` ||
    url.username || url.password
  ) {
    throw new Error("AUTH0_ISSUER_URL must be an HTTPS origin ending with /");
  }
  return createAccessTokenVerifier(
    issuer,
    audience,
    createRemoteJWKSet(new URL(".well-known/jwks.json", url)),
  );
}

export function createAccessTokenVerifier(
  issuer: string,
  audience: string,
  keys: JWTVerifyGetKey,
): VerifySubmissionOwner {
  return async (token) => {
    const { payload } = await jwtVerify(token, keys, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub"],
    });
    const subject = payload.sub;
    if (!subject?.trim() || payload.gty === "client-credentials" || subject.endsWith("@clients")) {
      throw new Error("A user access token is required");
    }
    return `oidc:${JSON.stringify([issuer, subject])}`;
  };
}
