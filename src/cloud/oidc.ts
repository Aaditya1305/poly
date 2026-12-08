import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
}

export interface OidcClaims {
  sub: string;
  email?: string;
  name?: string;
  tenantId?: string;
  orgId?: string;
  workspace?: string;
  roles: string[];
  iss?: string;
  aud?: string | string[];
  exp: number;
  nbf?: number;
  nonce?: string;
  jti?: string;
}

export interface OidcVerifyOptions {
  jwksUri?: string;
  jwks?: { keys: Array<Record<string, unknown>> };
  publicKeyPem?: string;
  hmacSecret?: string;
  expectedIssuer?: string;
  expectedAudience?: string;
  expectedNonce?: string;
  expectedTenantId?: string;
  clockSkewSeconds?: number;
  allowInsecureHttp?: boolean;
  timeoutMs?: number;
  jtiCachePath?: string;
}

export interface OidcTokenExchangeResult {
  accessToken: string;
  idToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  claims?: OidcClaims;
}

const consumedJtiCache = new Map<string, number>();

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

export function assertSecureRemoteUrl(rawUrl: string, allowInsecureHttp = false): void {
  const parsed = new URL(rawUrl);
  if (parsed.protocol === "https:") return;
  if (
    parsed.protocol === "http:" &&
    (isLoopbackHost(parsed.hostname) ||
      allowInsecureHttp ||
      process.env.POLY_ALLOW_INSECURE_HTTP === "1")
  ) {
    return;
  }
  throw new Error(
    `Refusing insecure HTTP endpoint '${rawUrl}'. HTTPS is required for non-loopback requests.`,
  );
}

function defaultJtiCachePath(): string {
  const polyHome = process.env.POLY_HOME?.trim() || path.join(os.homedir(), ".poly");
  return path.join(polyHome, "oidc-jti-cache.json");
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge, codeChallengeMethod: "S256" };
}

export function buildOidcAuthorizeUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce?: string;
  codeChallenge: string;
  scope?: string;
  tenantId?: string;
}): string {
  const url = new URL(params.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("scope", params.scope || "openid profile email");
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (params.nonce) url.searchParams.set("nonce", params.nonce);
  if (params.tenantId) url.searchParams.set("tenant", params.tenantId);
  return url.toString();
}

export async function exchangeOidcCode(params: {
  tokenEndpoint: string;
  clientId: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  timeoutMs?: number;
  allowInsecureHttp?: boolean;
}): Promise<OidcTokenExchangeResult> {
  assertSecureRemoteUrl(params.tokenEndpoint, params.allowInsecureHttp);
  const res = await fetch(params.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: params.clientId,
      code: params.code,
      redirect_uri: params.redirectUri,
      code_verifier: params.codeVerifier,
    }),
    signal: AbortSignal.timeout(params.timeoutMs ?? 15_000),
  });
  if (!res.ok) {
    throw new Error(`OIDC token exchange failed with HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    id_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  const accessToken = data.access_token || data.id_token;
  if (!accessToken) {
    throw new Error("OIDC token response did not include access_token or id_token");
  }
  return {
    accessToken,
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in,
  };
}

function consumeJtiOnce(
  scope: string,
  jti: string,
  expSec: number,
  cachePath = defaultJtiCachePath(),
): boolean {
  const now = Date.now();
  const persisted = new Map<string, number>(consumedJtiCache);
  try {
    if (fs.existsSync(cachePath)) {
      const disk = JSON.parse(fs.readFileSync(cachePath, "utf8")) as Record<string, unknown>;
      for (const [k, v] of Object.entries(disk)) {
        if (typeof v === "number" && v > now) {
          persisted.set(k, v);
        }
      }
    }
  } catch {
    // Proceed cleanly with in-memory replay map if disk file was unreadable.
  }

  for (const [k, expMs] of persisted.entries()) {
    if (expMs <= now) persisted.delete(k);
  }
  const key = `${scope}:${jti}`;
  if (persisted.has(key)) return false;

  const expireAt = Math.max(now + 60_000, expSec * 1000);
  persisted.set(key, expireAt);
  consumedJtiCache.set(key, expireAt);

  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(cachePath, JSON.stringify(Object.fromEntries(persisted.entries())), {
      encoding: "utf8",
      mode: 0o600,
    });
  } catch {
    // Non-fatal if cache directory is read-only.
  }
  return true;
}

export async function verifyOidcJwt(
  token: string,
  options: OidcVerifyOptions = {},
): Promise<{ valid: boolean; claims?: OidcClaims; error?: string }> {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { valid: false, error: "Malformed OIDC JWT" };
  }
  const [headerB64, payloadB64, sigB64] = parts;

  let header: { alg?: string; kid?: string };
  let rawClaims: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    rawClaims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { valid: false, error: "Unparseable OIDC JWT" };
  }

  const alg = typeof header?.alg === "string" ? header.alg : "";
  if (!alg || alg.toLowerCase() === "none") {
    return { valid: false, error: "OIDC JWT missing or disallowed algorithm" };
  }

  const sigBytes = Buffer.from(sigB64, "base64url");
  if (sigBytes.toString("base64url") !== sigB64) {
    return { valid: false, error: "Malformed OIDC JWT signature encoding" };
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  const hmacMap: Record<string, string> = { HS256: "sha256", HS384: "sha384", HS512: "sha512" };
  const rsaMap: Record<string, string> = { RS256: "sha256", RS384: "sha384", RS512: "sha512" };
  const ecMap: Record<string, string> = { ES256: "sha256", ES384: "sha384", ES512: "sha512" };

  let sigOk = false;
  if (hmacMap[alg]) {
    if (!options.hmacSecret) {
      return { valid: false, error: `Missing hmacSecret for '${alg}'` };
    }
    const expected = crypto
      .createHmac(hmacMap[alg], options.hmacSecret)
      .update(signingInput)
      .digest();
    sigOk = sigBytes.length === expected.length && crypto.timingSafeEqual(sigBytes, expected);
  } else if (rsaMap[alg] || ecMap[alg]) {
    let keyObj: crypto.KeyObject | null = null;
    if (options.publicKeyPem) {
      keyObj = crypto.createPublicKey(options.publicKeyPem);
    } else {
      let keys = options.jwks?.keys;
      if (!keys && options.jwksUri) {
        assertSecureRemoteUrl(options.jwksUri, options.allowInsecureHttp);
        const res = await fetch(options.jwksUri, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
        });
        if (!res.ok) return { valid: false, error: `Failed to fetch JWKS (${res.status})` };
        const jwksBody = (await res.json()) as { keys?: Array<Record<string, unknown>> };
        keys = jwksBody.keys;
      }
      if (keys && keys.length > 0) {
        const jwk = header.kid
          ? keys.find((k) => k.kid === header.kid)
          : keys.find((k) => k.use === "sig") || keys[0];
        if (jwk) {
          keyObj = crypto.createPublicKey({
            key: jwk as unknown as crypto.JsonWebKeyInput["key"],
            format: "jwk",
          });
        }
      }
    }
    if (!keyObj) {
      return { valid: false, error: "Unable to resolve OIDC public key for signature check" };
    }
    try {
      sigOk = rsaMap[alg]
        ? crypto.verify(rsaMap[alg], signingInput, keyObj, sigBytes)
        : crypto.verify(
            ecMap[alg],
            signingInput,
            { key: keyObj, dsaEncoding: "ieee-p1363" },
            sigBytes,
          );
    } catch {
      sigOk = false;
    }
  } else {
    return { valid: false, error: `Unsupported OIDC signing algorithm '${alg}'` };
  }

  if (!sigOk) {
    return { valid: false, error: "Invalid OIDC JWT signature" };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const skew = options.clockSkewSeconds ?? 30;
  if (typeof rawClaims.exp !== "number" || !Number.isFinite(rawClaims.exp)) {
    return { valid: false, error: "OIDC token missing required exp claim" };
  }
  if (nowSec >= rawClaims.exp + skew) {
    return { valid: false, error: "OIDC token has expired" };
  }
  if (typeof rawClaims.nbf === "number" && nowSec + skew < rawClaims.nbf) {
    return { valid: false, error: "OIDC token is not yet valid (nbf)" };
  }
  if (options.expectedIssuer && rawClaims.iss !== options.expectedIssuer) {
    return { valid: false, error: "OIDC token issuer mismatch" };
  }
  if (options.expectedAudience) {
    const auds = Array.isArray(rawClaims.aud)
      ? rawClaims.aud.map(String)
      : typeof rawClaims.aud === "string"
        ? [rawClaims.aud]
        : [];
    if (!auds.includes(options.expectedAudience)) {
      return { valid: false, error: "OIDC token audience mismatch" };
    }
  }
  if (options.expectedNonce && rawClaims.nonce !== options.expectedNonce) {
    return { valid: false, error: "OIDC token nonce mismatch" };
  }

  const tenantId =
    typeof rawClaims.tenantId === "string"
      ? rawClaims.tenantId
      : typeof rawClaims.orgId === "string"
        ? rawClaims.orgId
        : typeof rawClaims.tid === "string"
          ? rawClaims.tid
          : undefined;

  if (options.expectedTenantId && tenantId !== options.expectedTenantId) {
    return { valid: false, error: "OIDC token tenant scope mismatch" };
  }

  if (typeof rawClaims.jti === "string" && rawClaims.jti.trim()) {
    if (
      !consumeJtiOnce(
        tenantId || "global",
        rawClaims.jti.trim(),
        rawClaims.exp,
        options.jtiCachePath,
      )
    ) {
      return { valid: false, error: "OIDC token replay detected (duplicate jti)" };
    }
  }

  const roles = Array.isArray(rawClaims.roles)
    ? rawClaims.roles.map(String)
    : Array.isArray(rawClaims.groups)
      ? rawClaims.groups.map(String)
      : ["developer"];

  return {
    valid: true,
    claims: {
      sub: String(rawClaims.sub || ""),
      email: typeof rawClaims.email === "string" ? rawClaims.email : undefined,
      name: typeof rawClaims.name === "string" ? rawClaims.name : undefined,
      tenantId,
      orgId: typeof rawClaims.orgId === "string" ? rawClaims.orgId : tenantId,
      workspace: typeof rawClaims.workspace === "string" ? rawClaims.workspace : undefined,
      roles,
      iss: typeof rawClaims.iss === "string" ? rawClaims.iss : undefined,
      aud: rawClaims.aud as OidcClaims["aud"],
      exp: rawClaims.exp,
      nbf: typeof rawClaims.nbf === "number" ? rawClaims.nbf : undefined,
      nonce: typeof rawClaims.nonce === "string" ? rawClaims.nonce : undefined,
      jti: typeof rawClaims.jti === "string" ? rawClaims.jti : undefined,
    },
  };
}
