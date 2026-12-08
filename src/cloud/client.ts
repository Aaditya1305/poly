import {
  type MtlsOptions,
  ResilientHttpClient,
  resolveProxyForUrl,
} from "../network/resilient-http.js";
import { trimTrailingSlashes } from "../strings.js";
import { assertSecureRemoteUrl } from "./oidc.js";
import type {
  CachePurgeResult,
  CacheStatusReport,
  CloudHealthResponse,
  WorkspaceStats,
} from "./types.js";

export type PolyCloudErrorCode = "NETWORK_ERROR" | "HTTP_ERROR" | "AUTH_ERROR" | "PARSE_ERROR";

export class PolyCloudError extends Error {
  public readonly code: PolyCloudErrorCode;
  public readonly status?: number;

  constructor(code: PolyCloudErrorCode, message: string, status?: number, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "PolyCloudError";
    this.code = code;
    this.status = status;
  }
}

function toCloudError(err: unknown, code: PolyCloudErrorCode = "NETWORK_ERROR"): PolyCloudError {
  if (err instanceof PolyCloudError) return err;
  return new PolyCloudError(code, err instanceof Error ? err.message : String(err), undefined, err);
}

export interface PolyCloudClientOptions {
  apiUrl: string;
  failoverUrls?: string[];
  token: string;
  workspace?: string;
  tenantId?: string;
  timeoutMs?: number;
  proxyUrl?: string;
  mtls?: MtlsOptions;
  allowInsecureHttp?: boolean;
}

export class PolyCloudClient {
  readonly apiUrl: string;
  readonly failoverUrls: string[];
  readonly token: string;
  readonly workspace: string;
  readonly tenantId?: string;
  readonly timeoutMs: number;
  readonly resilientClient?: ResilientHttpClient;
  public lastError?: PolyCloudError;

  constructor(options: PolyCloudClientOptions) {
    this.apiUrl = trimTrailingSlashes(options.apiUrl);
    assertSecureRemoteUrl(this.apiUrl, options.allowInsecureHttp);
    this.failoverUrls = (options.failoverUrls || []).map((u) => {
      const normalized = trimTrailingSlashes(u);
      assertSecureRemoteUrl(normalized, options.allowInsecureHttp);
      return normalized;
    });
    this.token = options.token.trim();
    this.workspace = (options.workspace || "default").trim();
    this.tenantId = options.tenantId?.trim() || undefined;
    this.timeoutMs = options.timeoutMs || 15000;
    if (
      options.proxyUrl ||
      options.mtls ||
      this.failoverUrls.length > 0 ||
      resolveProxyForUrl(this.apiUrl)
    ) {
      this.resilientClient = new ResilientHttpClient({
        proxyUrl: options.proxyUrl,
        mtls: options.mtls,
        timeoutMs: this.timeoutMs,
      });
    }
  }

  private getAllUrls(urlPath: string): string[] {
    const sep = urlPath.includes("?") ? "&" : "?";
    const suffix = `${urlPath}${sep}team=${encodeURIComponent(this.workspace)}`;
    return [this.apiUrl, ...this.failoverUrls].map((base) => `${base}${suffix}`);
  }

  private getHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      "x-poly-team": this.workspace,
      ...(this.tenantId ? { "x-poly-tenant": this.tenantId } : {}),
    };
  }

  /**
   * Exchanges a verified OIDC ID/access token with the Poly Cloud control plane for a scoped session.
   */
  async authenticateOidc(params: {
    idToken: string;
    tenantId?: string;
    workspace?: string;
  }): Promise<{ ok: boolean; sessionToken?: string; tenantId?: string; error?: string }> {
    try {
      const res = await fetch(`${this.apiUrl}/api/v1/auth/oidc/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(params.tenantId ? { "x-poly-tenant": params.tenantId } : {}),
        },
        body: JSON.stringify({
          idToken: params.idToken,
          workspace: params.workspace || this.workspace,
          tenantId: params.tenantId || this.tenantId,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        let errorMsg = `OIDC login rejected (HTTP ${res.status})`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body.error) errorMsg = body.error;
        } catch (parseErr: unknown) {
          this.lastError = toCloudError(parseErr, "PARSE_ERROR");
        }
        return { ok: false, error: errorMsg };
      }
      const data = (await res.json()) as {
        sessionToken?: string;
        token?: string;
        tenantId?: string;
      };
      return {
        ok: true,
        sessionToken: data.sessionToken || data.token || params.idToken,
        tenantId: data.tenantId || params.tenantId || this.tenantId,
      };
    } catch (err: unknown) {
      const cloudErr = toCloudError(err, "NETWORK_ERROR");
      this.lastError = cloudErr;
      return { ok: false, error: cloudErr.message };
    }
  }

  private getUrl(urlPath: string): string {
    const sep = urlPath.includes("?") ? "&" : "?";
    return `${this.apiUrl}${urlPath}${sep}team=${encodeURIComponent(this.workspace)}`;
  }

  /**
   * Health probe and cluster latency measurement.
   */
  async healthCheck(): Promise<{
    ok: boolean;
    latencyMs: number;
    data?: CloudHealthResponse;
    error?: string;
  }> {
    const start = performance.now();
    try {
      if (this.resilientClient) {
        const res = await this.resilientClient.request(
          [this.apiUrl, ...this.failoverUrls].map((b) => `${b}/api/v1/health`),
          { method: "GET" },
        );
        return {
          ok: true,
          latencyMs: Math.round(performance.now() - start),
          data: JSON.parse(res.body.toString("utf8")) as CloudHealthResponse,
        };
      }
      const res = await fetch(`${this.apiUrl}/api/v1/health`, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const latencyMs = Math.round(performance.now() - start);
      if (!res.ok) {
        this.lastError = new PolyCloudError("HTTP_ERROR", `Health HTTP ${res.status}`, res.status);
        return { ok: false, latencyMs, error: this.lastError.message };
      }
      const data = (await res.json()) as CloudHealthResponse;
      return { ok: true, latencyMs, data };
    } catch (err: unknown) {
      const cloudErr = toCloudError(err, "NETWORK_ERROR");
      this.lastError = cloudErr;
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: cloudErr.message,
      };
    }
  }

  /**
   * Verifies authentication credentials and workspace accessibility.
   */
  async verifyAuth(): Promise<{
    ok: boolean;
    status?: number;
    error?: string;
    stats?: WorkspaceStats;
  }> {
    try {
      const res = await fetch(
        this.getUrl(`/api/v1/workspaces/${encodeURIComponent(this.workspace)}/stats`),
        {
          headers: this.getHeaders(),
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
      if (res.status === 401) {
        return { ok: false, status: 401, error: "Invalid or expired API token" };
      }
      if (res.status === 403) {
        return { ok: false, status: 403, error: "Token lacks required permissions for workspace" };
      }
      if (res.status === 404) {
        return {
          ok: false,
          status: 404,
          error: `Workspace '${this.workspace}' not found on server`,
        };
      }
      if (!res.ok) {
        return { ok: false, status: res.status, error: `Server returned HTTP ${res.status}` };
      }
      const body = (await res.json()) as { stats?: WorkspaceStats };
      return { ok: true, status: 200, stats: body.stats };
    } catch (err: unknown) {
      const cloudErr = toCloudError(err, "NETWORK_ERROR");
      this.lastError = cloudErr;
      return { ok: false, error: cloudErr.message };
    }
  }

  /**
   * Fetches ROI and cache hit statistics for the active workspace.
   */
  async getWorkspaceStats(): Promise<WorkspaceStats | null> {
    const auth = await this.verifyAuth();
    return auth.ok && auth.stats ? auth.stats : null;
  }

  /**
   * Composite status report: probes cluster latency and fetches workspace metrics.
   */
  async getStatus(): Promise<CacheStatusReport> {
    const health = await this.healthCheck();
    if (!health.ok) {
      return {
        healthy: false,
        apiUrl: this.apiUrl,
        workspace: this.workspace,
        latencyMs: health.latencyMs,
        errorMessage: health.error
          ? `Failed to connect to Poly Cloud API at ${this.apiUrl}: ${health.error}`
          : `Failed to connect to Poly Cloud API at ${this.apiUrl}`,
      };
    }

    const authCheck = await this.verifyAuth();
    if (!authCheck.ok) {
      return {
        healthy: false,
        apiUrl: this.apiUrl,
        workspace: this.workspace,
        latencyMs: health.latencyMs,
        health: health.data,
        errorMessage: authCheck.error || "Authentication failed",
      };
    }

    return {
      healthy: true,
      apiUrl: this.apiUrl,
      workspace: this.workspace,
      latencyMs: health.latencyMs,
      health: health.data,
      stats: authCheck.stats,
    };
  }

  /**
   * Invalidate remote cache artifacts for a specific branch or the entire workspace.
   */
  async purge(branch?: string): Promise<CachePurgeResult | null> {
    try {
      const bodyPayload = branch && branch !== "all" ? { branch } : {};
      const res = await fetch(
        this.getUrl(`/api/v1/workspaces/${encodeURIComponent(this.workspace)}/purge`),
        {
          method: "POST",
          headers: {
            ...this.getHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify(bodyPayload),
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );

      if (!res.ok) {
        this.lastError = new PolyCloudError("HTTP_ERROR", `Purge HTTP ${res.status}`, res.status);
        return null;
      }
      return (await res.json()) as CachePurgeResult;
    } catch (err: unknown) {
      this.lastError = toCloudError(err, "NETWORK_ERROR");
      return null;
    }
  }

  /**
   * Probes whether an artifact key exists in the remote cache.
   */
  async hasKey(hash: string): Promise<boolean> {
    try {
      const res = await fetch(this.getUrl(`/v8/artifacts/${encodeURIComponent(hash)}`), {
        method: "HEAD",
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return res.status === 200;
    } catch (err: unknown) {
      this.lastError = toCloudError(err, "NETWORK_ERROR");
      return false;
    }
  }

  /**
   * Streams and downloads a cached binary artifact.
   */
  async download(hash: string): Promise<Buffer | null> {
    try {
      const res = await fetch(this.getUrl(`/v8/artifacts/${encodeURIComponent(hash)}`), {
        method: "GET",
        headers: this.getHeaders(),
        redirect: "follow",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.status !== 200) {
        this.lastError = new PolyCloudError(
          "HTTP_ERROR",
          `Download HTTP ${res.status}`,
          res.status,
        );
        return null;
      }
      const arrayBuf = await res.arrayBuffer();
      return Buffer.from(arrayBuf);
    } catch (err: unknown) {
      this.lastError = toCloudError(err, "NETWORK_ERROR");
      return null;
    }
  }

  /**
   * Uploads an artifact binary payload to the remote cache.
   */
  async upload(
    hash: string,
    data: Buffer,
    options?: { tag?: string; durationMs?: number },
  ): Promise<boolean> {
    try {
      const headers: Record<string, string> = {
        ...this.getHeaders(),
        "Content-Type": "application/octet-stream",
        "Content-Length": data.length.toString(),
      };
      if (options?.tag) headers["x-artifact-tag"] = options.tag;
      if (options?.durationMs !== undefined) {
        headers["x-artifact-duration"] = options.durationMs.toString();
      }

      if (this.resilientClient) {
        const res = await this.resilientClient.request(
          this.getAllUrls(`/v8/artifacts/${encodeURIComponent(hash)}`),
          { method: "PUT", headers, body: data },
        );
        return res.statusCode >= 200 && res.statusCode < 300;
      }

      const res = await fetch(this.getUrl(`/v8/artifacts/${encodeURIComponent(hash)}`), {
        method: "PUT",
        headers,
        body: data,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return res.ok;
    } catch (err: unknown) {
      this.lastError = toCloudError(err, "NETWORK_ERROR");
      return false;
    }
  }

  /**
   * Invalidates a single artifact by hash.
   */
  async delete(hash: string): Promise<boolean> {
    try {
      const res = await fetch(this.getUrl(`/v8/artifacts/${encodeURIComponent(hash)}`), {
        method: "DELETE",
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return res.ok;
    } catch (err: unknown) {
      this.lastError = toCloudError(err, "NETWORK_ERROR");
      return false;
    }
  }
}
