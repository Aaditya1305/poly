import fs from "node:fs";
import path from "node:path";
import type { Ecosystem } from "../types.js";
import { resolveWorkspaceMembers } from "../workspace/config.js";
import { readCompositeLockfile } from "../workspace/lockfile.js";
import { OsvClient } from "./osv.js";
import type { AuditFinding, AuditReport, VulnerabilitySeverity } from "./types.js";

const SEVERITY_RANKS: Record<VulnerabilitySeverity, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export interface ScannedDependency {
  name: string;
  ecosystem: Ecosystem;
  version: string;
  memberPath: string;
}

export class CrossStackAuditor {
  private osvClient: OsvClient;

  constructor(osvClient?: OsvClient) {
    this.osvClient = osvClient ?? new OsvClient();
  }

  /**
   * Performs an end-to-end multi-language security audit across all workspace dependencies.
   */
  async audit(
    workspaceDir: string,
    options?: { failOn?: VulnerabilitySeverity },
  ): Promise<AuditReport> {
    const start = performance.now();
    const packagesToScan = this.collectDependencies(workspaceDir);

    const findings = await this.osvClient.queryPackages(packagesToScan);

    // Sort findings by highest severity first
    findings.sort((a, b) => SEVERITY_RANKS[b.severity] - SEVERITY_RANKS[a.severity]);

    const vulnerablePkgs = new Set(findings.map((f) => `${f.ecosystem}:${f.packageName}`));
    const durationMs = Math.round(performance.now() - start);

    let hasFailure = false;
    if (options?.failOn) {
      const minRank = SEVERITY_RANKS[options.failOn];
      hasFailure = findings.some((f) => SEVERITY_RANKS[f.severity] >= minRank);
    }

    return {
      scannedPackages: packagesToScan.length,
      vulnerablePackages: vulnerablePkgs.size,
      totalFindings: findings.length,
      findings,
      durationMs,
      hasFailure,
    };
  }

  collectDependencies(workspaceDir: string): ScannedDependency[] {
    const rootDir = path.resolve(workspaceDir);
    const dedup = new Map<string, ScannedDependency>();

    const addDep = (dep: ScannedDependency) => {
      const cleanVer = dep.version.replace(/^v(?=\d)/i, "").trim();
      if (!dep.name || !cleanVer) return;
      const key = `${dep.ecosystem}:${dep.name}@${cleanVer}:${dep.memberPath}`;
      if (!dedup.has(key)) {
        dedup.set(key, { ...dep, version: cleanVer });
      }
    };

    const scanTargets: Array<{ dir: string; memberPath: string; ecosystem?: Ecosystem }> = [
      { dir: rootDir, memberPath: "." },
    ];
    for (const member of resolveWorkspaceMembers(rootDir)) {
      if (path.resolve(member.absoluteDir) !== rootDir) {
        scanTargets.push({
          dir: member.absoluteDir,
          memberPath: member.relativeDir,
          ecosystem: member.context.ecosystem,
        });
      }
    }

    // 1. Parse real lockfiles and manifests in root + workspace members
    for (const target of scanTargets) {
      this.parsePackageLockJson(target.dir, target.memberPath, addDep);
      this.parsePnpmLockYaml(target.dir, target.memberPath, addDep);
      this.parsePackageJson(target.dir, target.memberPath, addDep);
      this.parseCargoLock(target.dir, target.memberPath, addDep);
      this.parseCargoToml(target.dir, target.memberPath, addDep);
      this.parseGoSum(target.dir, target.memberPath, addDep);
      this.parseGoMod(target.dir, target.memberPath, addDep);
      this.parseRequirementsTxt(target.dir, target.memberPath, addDep);
      this.parseUvLock(target.dir, target.memberPath, addDep);
    }

    // 2. Complement with poly.lock entries (for ecosystems/versions recorded there)
    const lock = readCompositeLockfile(rootDir);
    if (lock) {
      for (const member of lock.members) {
        for (const depStr of member.directDependencies) {
          const match = depStr.match(/^([a-z0-9_-]+):(.*)$/);
          if (match) {
            const ecosystem = match[1] as Ecosystem;
            const rest = match[2];
            const atIdx = rest.lastIndexOf("@");
            if (atIdx !== -1) {
              addDep({
                name: rest.substring(0, atIdx),
                ecosystem,
                version: rest.substring(atIdx + 1),
                memberPath: member.path,
              });
            } else {
              addDep({
                name: rest,
                ecosystem,
                version: "latest",
                memberPath: member.path,
              });
            }
          }
        }
      }
    }

    return Array.from(dedup.values());
  }

  private parsePackageLockJson(
    dir: string,
    memberPath: string,
    add: (d: ScannedDependency) => void,
  ): void {
    const file = path.join(dir, "package-lock.json");
    if (!fs.existsSync(file)) return;
    try {
      const json = JSON.parse(fs.readFileSync(file, "utf-8")) as {
        packages?: Record<string, { name?: string; version?: string }>;
        dependencies?: Record<string, { version?: string }>;
      };
      if (json.packages && typeof json.packages === "object") {
        for (const [pkgKey, info] of Object.entries(json.packages)) {
          if (!pkgKey || !info?.version) continue;
          const marker = "node_modules/";
          const idx = pkgKey.lastIndexOf(marker);
          const inferredName = info.name || (idx >= 0 ? pkgKey.slice(idx + marker.length) : pkgKey);
          if (inferredName) {
            add({ name: inferredName, ecosystem: "npm", version: info.version, memberPath });
          }
        }
      } else if (json.dependencies && typeof json.dependencies === "object") {
        for (const [name, info] of Object.entries(json.dependencies)) {
          if (info?.version) {
            add({ name, ecosystem: "npm", version: info.version, memberPath });
          }
        }
      }
    } catch {
      // Malformed lockfile skipped safely
    }
  }

  private parsePnpmLockYaml(
    dir: string,
    memberPath: string,
    add: (d: ScannedDependency) => void,
  ): void {
    const file = path.join(dir, "pnpm-lock.yaml");
    if (!fs.existsSync(file)) return;
    try {
      const content = fs.readFileSync(file, "utf-8");
      const lines = content.split(/\r?\n/);
      let inPackages = false;
      for (const line of lines) {
        if (/^(packages|snapshots):\s*$/.test(line)) {
          inPackages = true;
          continue;
        }
        if (inPackages && /^\S/.test(line) && !line.startsWith("#")) {
          inPackages = false;
          continue;
        }
        if (!inPackages) continue;
        // Match keys like: "  /lodash@4.17.21:" or "  '@scope/pkg@1.2.3':" or "  lodash@4.17.21(react@18):"
        const m = line.match(/^\s{2}['"]?\/?([^'"\s:(][^'"\s(:]*)@([0-9][^'"\s(:)]*)/);
        if (m) {
          add({ name: m[1], ecosystem: "npm", version: m[2], memberPath });
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  private parsePackageJson(
    dir: string,
    memberPath: string,
    add: (d: ScannedDependency) => void,
  ): void {
    const file = path.join(dir, "package.json");
    if (!fs.existsSync(file)) return;
    try {
      const pkg = JSON.parse(fs.readFileSync(file, "utf-8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      for (const deps of [pkg.dependencies, pkg.devDependencies]) {
        if (!deps) continue;
        for (const [name, rawVer] of Object.entries(deps)) {
          if (!rawVer || rawVer.startsWith("workspace:") || rawVer.startsWith("file:")) continue;
          const version = rawVer.replace(/^[~^>=<\s]+/, "").trim();
          if (version) {
            add({ name, ecosystem: "npm", version, memberPath });
          }
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  private parseTomlPackageBlocks(
    filePath: string,
    ecosystem: Ecosystem,
    memberPath: string,
    add: (d: ScannedDependency) => void,
  ): void {
    if (!fs.existsSync(filePath)) return;
    try {
      const content = fs.readFileSync(filePath, "utf-8");
      const blocks = content.split(/\[\[package\]\]/g).slice(1);
      for (const block of blocks) {
        const nextSection = block.split(/\n\[/)[0];
        const nameMatch = nextSection.match(/^\s*name\s*=\s*"([^"]+)"/m);
        const verMatch = nextSection.match(/^\s*version\s*=\s*"([^"]+)"/m);
        if (nameMatch?.[1] && verMatch?.[1]) {
          add({ name: nameMatch[1], ecosystem, version: verMatch[1], memberPath });
        }
      }
    } catch {
      // Ignore malformed TOML
    }
  }

  private parseCargoLock(dir: string, memberPath: string, add: (d: ScannedDependency) => void) {
    this.parseTomlPackageBlocks(path.join(dir, "Cargo.lock"), "cargo", memberPath, add);
  }

  private parseUvLock(dir: string, memberPath: string, add: (d: ScannedDependency) => void) {
    this.parseTomlPackageBlocks(path.join(dir, "uv.lock"), "pypi", memberPath, add);
  }

  private parseCargoToml(dir: string, memberPath: string, add: (d: ScannedDependency) => void) {
    const file = path.join(dir, "Cargo.toml");
    if (!fs.existsSync(file)) return;
    try {
      const content = fs.readFileSync(file, "utf-8");
      const depSection = content.match(/\[(?:dev-)?dependencies\]([\s\S]*?)(?=\n\[|$)/g);
      if (!depSection) return;
      for (const sec of depSection) {
        for (const line of sec.split(/\r?\n/)) {
          const simple = line.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*"([^"]+)"/);
          const obj = line.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*{[^}]*version\s*=\s*"([^"]+)"/);
          const m = obj ?? simple;
          if (m) {
            add({
              name: m[1],
              ecosystem: "cargo",
              version: m[2].replace(/^[~^>=<\s]+/, ""),
              memberPath,
            });
          }
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  private parseGoSum(dir: string, memberPath: string, add: (d: ScannedDependency) => void) {
    const file = path.join(dir, "go.sum");
    if (!fs.existsSync(file)) return;
    try {
      const lines = fs.readFileSync(file, "utf-8").split(/\r?\n/);
      for (const line of lines) {
        const m = line.match(/^\s*(\S+)\s+(v[0-9][^\s/]+)/);
        if (m) {
          add({ name: m[1], ecosystem: "go", version: m[2], memberPath });
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  private parseGoMod(dir: string, memberPath: string, add: (d: ScannedDependency) => void) {
    const file = path.join(dir, "go.mod");
    if (!fs.existsSync(file)) return;
    try {
      const lines = fs.readFileSync(file, "utf-8").split(/\r?\n/);
      for (const line of lines) {
        const m = line.match(/^\s*(?:require\s+)?([a-zA-Z0-9.-]+\/[^\s]+)\s+(v[0-9][^\s]+)/);
        if (m) {
          add({ name: m[1], ecosystem: "go", version: m[2], memberPath });
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  private parseRequirementsTxt(
    dir: string,
    memberPath: string,
    add: (d: ScannedDependency) => void,
  ) {
    const file = path.join(dir, "requirements.txt");
    if (!fs.existsSync(file)) return;
    try {
      const lines = fs.readFileSync(file, "utf-8").split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.split("#")[0].trim();
        if (!line || line.startsWith("-")) continue;
        const m = line.match(
          /^([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?\s*(?:===|==|>=|<=|~=|!=)\s*([^;,\s]+)/,
        );
        if (m) {
          add({ name: m[1], ecosystem: "pypi", version: m[2], memberPath });
        }
      }
    } catch {
      // Ignore parse error
    }
  }
}
