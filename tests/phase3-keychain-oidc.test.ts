import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  OsKeychainStore,
  PolyCloudClient,
  buildOidcAuthorizeUrl,
  deleteUserConfig,
  generatePkcePair,
  handleOidcLogin,
  loadUserConfig,
  resolveCloudConfig,
  saveUserConfig,
  verifyOidcJwt,
} from "../src/cloud/index.js";

test("Phase 3 (poly): OS Keychain / DPAPI credential storage leaves no plaintext token in config.json", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-keychain-"));
  const cfgPath = path.join(tmpDir, "config.json");

  try {
    await t.test("saveUserConfig stores tokenRef and omits plaintext token on disk", () => {
      const secret = "poly_tok_super_secret_987654";
      saveUserConfig(
        {
          apiUrl: "https://cache.ritualdev.in",
          token: secret,
          workspace: "eng-core",
          tenantId: "tenant-alpha",
          user: { name: "alice", role: "admin" },
        },
        cfgPath,
      );

      const rawOnDisk = fs.readFileSync(cfgPath, "utf8");
      const parsedOnDisk = JSON.parse(rawOnDisk) as Record<string, unknown>;
      assert.equal(parsedOnDisk.token, undefined);
      assert.ok(String(parsedOnDisk.tokenRef || "").startsWith("keychain://poly-cloud/"));
      assert.ok(!rawOnDisk.includes(secret), "Plaintext token must never appear in config.json");

      const loaded = loadUserConfig(cfgPath);
      assert.equal(loaded?.token, secret);
      assert.equal(loaded?.tenantId, "tenant-alpha");
      assert.equal(loaded?.workspace, "eng-core");

      assert.equal(deleteUserConfig(cfgPath), true);
      assert.equal(loadUserConfig(cfgPath), null);
    });

    await t.test("migrates legacy plaintext config.json to OS Keychain/DPAPI on load", () => {
      const legacySecret = "poly_tok_legacy_plaintext_001";
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({
          apiUrl: "https://cache.ritualdev.in",
          token: legacySecret,
          workspace: "legacy-ws",
        }),
      );

      const migrated = loadUserConfig(cfgPath);
      assert.equal(migrated?.token, legacySecret);

      const diskAfter = fs.readFileSync(cfgPath, "utf8");
      assert.ok(!diskAfter.includes(legacySecret), "Legacy plaintext token must be scrubbed");
      assert.ok(JSON.parse(diskAfter).tokenRef);
    });

    await t.test(
      "supports POLY_CLOUD_TOKEN env override and macOS/Linux/encrypted-file backends",
      () => {
        process.env.POLY_CLOUD_URL = "https://env-cloud.ritualdev.in";
        process.env.POLY_CLOUD_TOKEN = "poly_cloud_env_token_xyz";
        try {
          const resolved = resolveCloudConfig(undefined, cfgPath);
          assert.equal(resolved?.token, "poly_cloud_env_token_xyz");
        } finally {
          // biome-ignore lint/performance/noDelete: env cleanup
          delete process.env.POLY_CLOUD_URL;
          // biome-ignore lint/performance/noDelete: env cleanup
          delete process.env.POLY_CLOUD_TOKEN;
        }

        const calls: Array<{ file: string; args: string[]; input?: string }> = [];
        const macStore = new OsKeychainStore({
          platform: "darwin",
          baseDir: path.join(tmpDir, "mac-cred"),
          runner: {
            execFileSync: (file, args, opts) => {
              calls.push({ file, args, input: opts?.input });
              if (args[0] === "find-generic-password") return "mac-secret-val\n";
              return "";
            },
          },
        });
        const macStored = macStore.setSecret("user1", "mac-secret-val");
        assert.equal(macStored.backend, "macos-keychain");
        assert.equal(macStore.getSecret(macStored.ref, "macos-keychain"), "mac-secret-val");
        assert.equal(calls[0].file, "security");

        const vaultStore = new OsKeychainStore({
          backend: "encrypted-file",
          baseDir: path.join(tmpDir, "enc-vault"),
        });
        const encStored = vaultStore.setSecret("acct1", "aes-secret-val");
        assert.equal(encStored.backend, "encrypted-file");
        assert.equal(vaultStore.getSecret(encStored.ref, "encrypted-file"), "aes-secret-val");
        vaultStore.deleteSecret(encStored.ref);
        assert.equal(vaultStore.getSecret(encStored.ref, "encrypted-file"), null);
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Phase 3 (poly): OIDC PKCE login, JWKS verification, jti replay cache, and tenant headers", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" }) as Record<string, unknown>;
  jwk.kid = "poly-jwks-2026";
  jwk.use = "sig";
  jwk.alg = "RS256";

  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT", kid: "poly-jwks-2026" }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: "usr_poly_9",
      email: "dev@tenant-x.test",
      name: "Tenant Dev",
      tenantId: "tenant-x",
      workspace: "monorepo-x",
      roles: ["admin"],
      iss: "https://idp.tenant-x.test",
      aud: "poly-cli",
      iat: nowSec,
      exp: nowSec + 600,
      jti: `poly-jti-${Date.now()}`,
    }),
  ).toString("base64url");
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  const sig = signer.sign(privateKey).toString("base64url");
  const idToken = `${header}.${payload}.${sig}`;

  let observedTenantHeader = "";
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-oidc-"));
  const cfgPath = path.join(tmpDir, "config.json");

  let port = 0;
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    if (reqUrl.pathname === "/.well-known/jwks.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (reqUrl.pathname === "/oauth/token" && req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ access_token: idToken, id_token: idToken, expires_in: 600 }));
      return;
    }
    if (reqUrl.pathname === "/api/v1/auth/oidc/verify" && req.method === "POST") {
      observedTenantHeader = String(req.headers["x-poly-tenant"] || "");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          sessionToken: "poly_session_scoped_tenant_x",
          tenantId: "tenant-x",
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      port = (server.address() as { port: number }).port;
      resolve();
    });
  });

  try {
    const pkce = generatePkcePair();
    assert.equal(pkce.codeChallengeMethod, "S256");
    const authUrl = buildOidcAuthorizeUrl({
      authorizationEndpoint: `http://127.0.0.1:${port}/oauth/authorize`,
      clientId: "poly-cli",
      redirectUri: "http://127.0.0.1:8787/callback",
      state: "state-123",
      codeChallenge: pkce.codeChallenge,
      tenantId: "tenant-x",
    });
    assert.ok(authUrl.includes("code_challenge_method=S256"));
    assert.ok(authUrl.includes("tenant=tenant-x"));

    const ok = await handleOidcLogin({
      url: `http://127.0.0.1:${port}`,
      tokenEndpoint: `http://127.0.0.1:${port}/oauth/token`,
      clientId: "poly-cli",
      code: "auth-code-abc",
      codeVerifier: pkce.codeVerifier,
      jwksUri: `http://127.0.0.1:${port}/.well-known/jwks.json`,
      expectedIssuer: "https://idp.tenant-x.test",
      expectedAudience: "poly-cli",
      tenantId: "tenant-x",
      customConfigPath: cfgPath,
    });
    assert.equal(ok, true);
    assert.equal(observedTenantHeader, "tenant-x");

    const loaded = loadUserConfig(cfgPath);
    assert.equal(loaded?.token, "poly_session_scoped_tenant_x");
    assert.equal(loaded?.tenantId, "tenant-x");
    assert.equal(loaded?.workspace, "monorepo-x");
    assert.equal(loaded?.authMethod, "oidc");

    // Replaying the same jti directly through verifyOidcJwt must fail
    const replay = await verifyOidcJwt(idToken, {
      jwks: { keys: [jwk] },
      expectedIssuer: "https://idp.tenant-x.test",
      expectedAudience: "poly-cli",
    });
    assert.equal(replay.valid, false);
    assert.match(replay.error || "", /replay/i);

    const client = new PolyCloudClient({
      apiUrl: `http://127.0.0.1:${port}`,
      token: loaded?.token || "",
      workspace: loaded?.workspace,
      tenantId: loaded?.tenantId,
    });
    assert.equal(client.tenantId, "tenant-x");
  } finally {
    await new Promise<void>((res) => server.close(() => res()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
