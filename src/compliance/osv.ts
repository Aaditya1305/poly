import fs from "node:fs";
import path from "node:path";
import { engineRegistry } from "../engines/registry.js";
import { type MtlsOptions, ResilientHttpClient } from "../network/resilient-http.js";
import { cleanVersion, parseSemver } from "../outdated/semver.js";
import type { Ecosystem } from "../types.js";
import type { AuditFinding, VulnerabilitySeverity } from "./types.js";

export interface OsvClientOptions {
  offlineDbPath?: string;
  osvMirrorUrl?: string;
  failoverMirrorUrls?: string[];
  proxyUrl?: string;
  mtls?: MtlsOptions;
  airGapped?: boolean;
}

interface OsvQueryItem {
  package: {
    name: string;
    ecosystem: string;
  };
  version?: string;
}

interface OsvBatchRequest {
  queries: OsvQueryItem[];
}

interface OsvVulnRecord {
  id: string;
  summary?: string;
  details?: string;
  database_specific?: {
    severity?: string;
    github_reviewed?: boolean;
  };
  severity?: Array<{
    type: string;
    score: string;
  }>;
  affected?: Array<{
    package?: {
      name: string;
      ecosystem: string;
    };
    versions?: string[];
    ranges?: Array<{
      type: string;
      events?: Array<{
        introduced?: string;
        fixed?: string;
      }>;
    }>;
  }>;
  references?: Array<{
    type: string;
    url: string;
  }>;
}

interface OsvBatchResponse {
  results: Array<{
    vulns?: OsvVulnRecord[];
  }>;
}

export class OsvClient {
  private readonly batchUrl: string;
  private readonly vulnUrl: string;
  private readonly mirrorBases: string[];
  private readonly resilientClient?: ResilientHttpClient;
  private readonly offlineDbPath?: string;
  private readonly airGapped: boolean;
  private static readonly MAX_BATCH_SIZE = 500;

  constructor(options: OsvClientOptions = {}) {
    const mirrorBase = (
      options.osvMirrorUrl ||
      process.env.POLY_OSV_MIRROR_URL ||
      "https://api.osv.dev"
    ).replace(/\/+$/, "");
    this.mirrorBases = [
      mirrorBase,
      ...(options.failoverMirrorUrls || []).map((u) => u.replace(/\/+$/, "")),
    ];
    this.batchUrl = `${mirrorBase}/v1/querybatch`;
    this.vulnUrl = `${mirrorBase}/v1/vulns`;
    this.offlineDbPath = options.offlineDbPath || process.env.POLY_OSV_OFFLINE_DB;
    this.airGapped = options.airGapped ?? process.env.POLY_AIR_GAPPED === "1";
    if (options.proxyUrl || options.mtls || this.mirrorBases.length > 1) {
      this.resilientClient = new ResilientHttpClient({
        proxyUrl: options.proxyUrl,
        mtls: options.mtls,
        timeoutMs: 10_000,
      });
    }
  }

  /**
   * Queries the offline OSV bundle (if configured/air-gapped) or remote/mirror OSV endpoint
   * in batches of up to 500 packages, hydrating minimal batch stubs via /v1/vulns/{id}.
   */
  async queryPackages(
    packages: Array<{ name: string; ecosystem: Ecosystem; version: string; memberPath: string }>,
  ): Promise<AuditFinding[]> {
    const queryable = packages
      .map((pkg) => ({ pkg, osvEcosystem: this.mapEcosystemToOsv(pkg.ecosystem) }))
      .filter((entry): entry is { pkg: (typeof packages)[number]; osvEcosystem: string } =>
        Boolean(entry.osvEcosystem),
      );

    if (queryable.length === 0) {
      return [];
    }

    if (this.offlineDbPath) {
      return this.queryOfflineDb(queryable);
    }

    if (this.airGapped) {
      return [];
    }

    const queries: OsvQueryItem[] = queryable.map(({ pkg, osvEcosystem }) => {
      let osvName = pkg.name;
      if (osvEcosystem === "Maven" && osvName.includes("/")) {
        osvName = osvName.replace("/", ":");
      } else if (osvEcosystem === "SwiftURL") {
        osvName = osvName.replace(/^https?:\/\//i, "").replace(/\.git$/i, "");
      }
      return {
        package: {
          name: osvName,
          ecosystem: osvEcosystem,
        },
        version: pkg.version.replace(/^[~^>=<\s]+/, "").trim(),
      };
    });

    try {
      const batches: Array<{ startIdx: number; items: OsvQueryItem[] }> = [];
      for (let i = 0; i < queries.length; i += OsvClient.MAX_BATCH_SIZE) {
        batches.push({
          startIdx: i,
          items: queries.slice(i, i + OsvClient.MAX_BATCH_SIZE),
        });
      }

      const batchResponses = await Promise.all(
        batches.map(async (batch) => {
          if (this.resilientClient) {
            const res = await this.resilientClient.request(
              this.mirrorBases.map((b) => `${b}/v1/querybatch`),
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "User-Agent": "poly-cli/0.6.2 (RitualDev Lab)",
                },
                body: JSON.stringify({ queries: batch.items }),
              },
            );
            const json = JSON.parse(res.body.toString("utf8")) as OsvBatchResponse;
            return { startIdx: batch.startIdx, results: json.results ?? [] };
          }
          const response = await fetch(this.batchUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "User-Agent": "poly-cli/0.1.0 (RitualDev Lab)",
            },
            body: JSON.stringify({ queries: batch.items }),
            signal: AbortSignal.timeout(10000),
          });
          if (!response.ok) return { startIdx: batch.startIdx, results: [] };
          const json = (await response.json()) as OsvBatchResponse;
          return { startIdx: batch.startIdx, results: json.results ?? [] };
        }),
      );

      // Collect raw matches and unique vuln IDs needing /v1/vulns/{id} hydration
      const rawMatches: Array<{
        pkg: (typeof packages)[number];
        vuln: OsvVulnRecord;
      }> = [];
      const idsToHydrate = new Set<string>();

      for (const batchRes of batchResponses) {
        batchRes.results.forEach((result, localIdx) => {
          if (!result.vulns || result.vulns.length === 0) return;
          const targetPkg = queryable[batchRes.startIdx + localIdx]?.pkg;
          if (!targetPkg) return;
          for (const vuln of result.vulns) {
            rawMatches.push({ pkg: targetPkg, vuln });
            if (!vuln.summary || !vuln.affected) {
              idsToHydrate.add(vuln.id);
            }
          }
        });
      }

      const hydratedCache = await this.hydrateVulns(Array.from(idsToHydrate));
      const findings: AuditFinding[] = [];

      for (const { pkg: targetPkg, vuln: rawVuln } of rawMatches) {
        const hydrated = hydratedCache.get(rawVuln.id);
        const vuln: OsvVulnRecord = hydrated
          ? { ...rawVuln, ...hydrated, id: rawVuln.id }
          : rawVuln;
        const severity = this.normalizeSeverity(vuln);
        const targetOsvEcosystem = this.mapEcosystemToOsv(targetPkg.ecosystem);
        let fixedVersion: string | undefined;

        for (const affected of vuln.affected ?? []) {
          if (
            affected.package?.ecosystem &&
            targetOsvEcosystem &&
            affected.package.ecosystem !== targetOsvEcosystem
          ) {
            continue;
          }
          for (const range of affected.ranges ?? []) {
            for (const event of range.events ?? []) {
              if (event.fixed) {
                fixedVersion = event.fixed;
                break;
              }
            }
            if (fixedVersion) break;
          }
          if (fixedVersion) break;
        }

        const refUrl = vuln.references?.[0]?.url ?? `https://osv.dev/vulnerability/${vuln.id}`;

        findings.push({
          id: vuln.id,
          packageName: targetPkg.name,
          ecosystem: targetPkg.ecosystem,
          installedVersion: targetPkg.version,
          severity,
          summary: vuln.summary ?? "Known security vulnerability",
          details: vuln.details,
          fixedVersion,
          referenceUrl: refUrl,
          memberPath: targetPkg.memberPath,
        });
      }

      return findings;
    } catch {
      // Return empty findings if offline / network unreachable
      return [];
    }
  }

  private async hydrateVulns(vulnIds: string[]): Promise<Map<string, OsvVulnRecord>> {
    const cache = new Map<string, OsvVulnRecord>();
    if (vulnIds.length === 0) return cache;

    const concurrency = 12;
    for (let i = 0; i < vulnIds.length; i += concurrency) {
      const slice = vulnIds.slice(i, i + concurrency);
      await Promise.all(
        slice.map(async (id) => {
          try {
            const res = await fetch(`${this.vulnUrl}/${encodeURIComponent(id)}`, {
              headers: {
                Accept: "application/json",
                "User-Agent": "poly-cli/0.1.0 (RitualDev Lab)",
              },
              signal: AbortSignal.timeout(8000),
            });
            if (res.ok) {
              const record = (await res.json()) as OsvVulnRecord;
              if (record && typeof record.id === "string" && record.id.length > 0) {
                cache.set(id, record);
              }
            }
          } catch {
            // Fall back to batch stub if single hydration request fails
          }
        }),
      );
    }
    return cache;
  }

  private cmpSemver(a: string, b: string): number {
    const [ma, mia, pa] = parseSemver(a);
    const [mb, mib, pb] = parseSemver(b);
    if (ma !== mb) return ma - mb;
    if (mia !== mib) return mia - mib;
    return pa - pb;
  }

  private normalizeOsvPackageName(name: string, osvEcosystem: string): string {
    if (osvEcosystem === "Maven" && name.includes("/")) return name.replace("/", ":");
    if (osvEcosystem === "SwiftURL")
      return name.replace(/^https?:\/\//i, "").replace(/\.git$/i, "");
    return name;
  }

  private loadOfflineRecords(): OsvVulnRecord[] {
    const offlinePath = this.offlineDbPath;
    if (!offlinePath || !fs.existsSync(offlinePath)) return [];
    const stat = fs.statSync(offlinePath);
    const files = stat.isDirectory()
      ? fs
          .readdirSync(offlinePath)
          .filter((f) => f.endsWith(".json"))
          .map((f) => path.join(offlinePath, f))
      : [offlinePath];

    const records: OsvVulnRecord[] = [];
    for (const file of files) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as
          | OsvVulnRecord
          | OsvVulnRecord[]
          | { vulns?: OsvVulnRecord[] };
        if (Array.isArray(parsed)) records.push(...parsed);
        else if (parsed && "vulns" in parsed && Array.isArray(parsed.vulns))
          records.push(...parsed.vulns);
        else if (parsed && "id" in parsed && typeof parsed.id === "string") records.push(parsed);
      } catch {
        // Ignore malformed offline DB shard
      }
    }
    return records;
  }

  private queryOfflineDb(
    queryable: Array<{
      pkg: { name: string; ecosystem: Ecosystem; version: string; memberPath: string };
      osvEcosystem: string;
    }>,
  ): AuditFinding[] {
    const records = this.loadOfflineRecords();
    const findings: AuditFinding[] = [];

    for (const { pkg, osvEcosystem } of queryable) {
      const targetName = this.normalizeOsvPackageName(pkg.name, osvEcosystem).toLowerCase();
      const installedClean = cleanVersion(pkg.version);

      for (const vuln of records) {
        for (const affected of vuln.affected ?? []) {
          if (!affected.package) continue;
          if (affected.package.ecosystem.toLowerCase() !== osvEcosystem.toLowerCase()) continue;
          if (affected.package.name.toLowerCase() !== targetName) continue;

          let matched = false;
          let fixedVersion: string | undefined;

          if (Array.isArray(affected.versions) && affected.versions.includes(installedClean)) {
            matched = true;
          }

          for (const range of affected.ranges ?? []) {
            let introduced = "0.0.0";
            let rangeFixed: string | undefined;
            for (const ev of range.events ?? []) {
              if (ev.introduced) introduced = ev.introduced === "0" ? "0.0.0" : ev.introduced;
              if (ev.fixed) {
                rangeFixed = ev.fixed;
                fixedVersion = ev.fixed;
              }
            }
            if (
              this.cmpSemver(installedClean, introduced) >= 0 &&
              (!rangeFixed || this.cmpSemver(installedClean, rangeFixed) < 0)
            ) {
              matched = true;
            }
          }

          if (matched) {
            findings.push({
              id: vuln.id,
              packageName: pkg.name,
              ecosystem: pkg.ecosystem,
              installedVersion: pkg.version,
              severity: this.normalizeSeverity(vuln),
              summary: vuln.summary ?? "Known security vulnerability",
              details: vuln.details,
              fixedVersion,
              referenceUrl: vuln.references?.[0]?.url ?? `https://osv.dev/vulnerability/${vuln.id}`,
              memberPath: pkg.memberPath,
            });
            break;
          }
        }
      }
    }

    return findings;
  }

  private mapEcosystemToOsv(ecosystem: Ecosystem): string | undefined {
    return engineRegistry.getOsvEcosystem(ecosystem);
  }

  private normalizeSeverity(vuln: {
    database_specific?: { severity?: string };
    severity?: Array<{ type?: string; score?: string }>;
  }): VulnerabilitySeverity {
    const raw = (vuln.database_specific?.severity ?? "").toUpperCase();
    if (raw.includes("CRITICAL")) return "CRITICAL";
    if (raw.includes("HIGH")) return "HIGH";
    if (raw.includes("MODERATE") || raw.includes("MEDIUM")) return "MEDIUM";
    if (raw.includes("LOW")) return "LOW";

    // Fallback: check CVSS vector if available
    const cvssScore = vuln.severity?.find((s) => s.type?.includes("CVSS"))?.score;
    if (cvssScore) {
      // If numeric score
      const numeric = Number.parseFloat(cvssScore);
      if (!Number.isNaN(numeric)) {
        if (numeric >= 9.0) return "CRITICAL";
        if (numeric >= 7.0) return "HIGH";
        if (numeric >= 4.0) return "MEDIUM";
        return "LOW";
      }
    }

    return "MEDIUM";
  }
}
