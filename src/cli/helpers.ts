import type { VulnerabilitySeverity } from "../compliance/index.js";
import type { FirewallBlockError } from "../security/index.js";
import { POLY_VERSION } from "../version.js";

export const VERSION = POLY_VERSION;

export const HELP_TEXT = `
⚡ poly — The Universal Polyglot CLI Package & Dependency Orchestrator
Version: ${VERSION}

USAGE:
  poly <command> [arguments] [options]

COMMANDS:
  add <package...>    Add dependencies (supports shorthand 'npm:zod', 'pypi:fastapi', 'cargo:tokio')
  remove, rm <pkg...> Remove dependencies using the active ecosystem manager
  install, sync, i    Install & sync dependencies across workspace members
  update, up [pkg...] Upgrade dependencies across all ecosystems
  upgrade [pkg...]    Batch upgrade dependencies across monorepo and update poly.lock
  outdated            Scan outdated dependencies across all 60 ecosystems (--json)
  run <task>          Run cross-stack orchestrated tasks (e.g. 'poly run dev', 'poly run test')
  test                Run unit and integration test suites across all stack members
  list, ls            List all workspace members and direct dependencies (--json for compact)
  detect              Detect and inspect ecosystems, manifests, and primary context (--json for compact)
  lock                Manage or verify composite 'poly.lock'
  audit               Scan dependencies across all ecosystems for known security vulnerabilities (OSV)
  fix [--dry-run]     Automatically patch vulnerabilities discovered during audit
  license             Audit license compliance and detect copyleft contamination risks (GPL/AGPL)
  sbom                Generate compliant CycloneDX v1.5 or SPDX v2.3 Software Bill of Materials
  cache <cmd>         Manage CI dependency cache (save, restore, clean, status, purge)
  login               Authenticate against hosted poly-cloud-api server (~/.poly/config.json)
  logout              Remove stored poly-cloud-api authentication credentials
  whoami              Show active authenticated identity and Poly Cloud API server
  registry test       Verify reachability and latency of enterprise registry mirrors
  doctor [--fix]      Diagnose toolchains/network health (--fix applies remediations & hints)
  docker              Generate multi-stage production Dockerfile, compose, and devcontainer
  attest <cmd>        Generate, sign, or verify SLSA v1.0 in-toto supply chain attestations
  policy              Evaluate corporate compliance policy (license whitelist & CVE thresholds)
  mcp [install]       Start stdio MCP server or inject config across AI coding agents
  setup-mcp           Wire Claude Code, Cursor, Windsurf, Cline, Copilot, Codex & Antigravity
  init [--ide|--mcp]  Initialize workspace, IDE directives, or MCP server configs
  completion <shell>  Generate native shell tab auto-completion (bash, zsh, fish, powershell)
  which <ecosystem>   Show active CLI binary for any of the 60 built-in ecosystems (npm, pypi, cargo, go, zig, clojars, docker, terraform, nix, homebrew, apt, ...)

OPTIONS:
  -D, --dev           Install as a development dependency
  --frozen            Enforce zero-drift in CI (fails if poly.lock is out of sync)
  --verify, --check   Verify poly.lock against disk state without installing
  --fail-on <level>   Threshold to fail audit (critical, high, medium, low)
  --format <fmt>      Output format (table, json, sarif, cyclonedx, spdx)
  --json              Machine-readable JSON output mode across commands
  --output, -o <file> Save report or SBOM artifact to disk
  --filter <pattern>  Filter workspace members by directory path pattern
  --affected          Run tasks/tests only on projects affected by git changes
  --base <ref>        Git base reference for affected diffing (default: origin/main)
  --url, -u <url>     Poly Cloud API server URL (for login, cache status)
  --token, -t <tok>   Poly Cloud API authentication token
  --workspace, -w <ws> Workspace slug (default: 'default')
  --branch, -b <name> Branch name for cache operations (default: current git branch)
  --all               Operate across all detected ecosystems in parallel / purge all branches
  --silent, -s        Suppress detailed subprocess stdout logs
  -h, --help          Show this help message
  -v, --version       Show poly version

EXAMPLES:
  poly add npm:zod
  poly add pypi:fastapi -D
  poly add cargo:tokio
  poly install --frozen      # CI/CD mode: fails on untracked dependency drift
  poly sync                  # Synchronizes all polyglot monorepo members
  poly test --affected       # Runs tests only on packages affected by git diff
  poly run build --affected  # Builds only changed services & downstream consumers
  poly audit --fail-on high  # Fails build if HIGH or CRITICAL CVEs exist
  poly audit --format sarif -o security.sarif # Exports standard SARIF for GitHub
  poly license --check       # Flags forbidden AGPL/GPL copyleft licenses
  poly sbom --format cyclonedx -o sbom.json   # Exports CycloneDX 1.5 SBOM
`;

export interface CliContext {
  args: string[];
  command: string;
  cwd: string;
  positionalArgs: string[];
  isDev: boolean;
  isAll: boolean;
  isFrozen: boolean;
  isVerify: boolean;
  isSilent: boolean;
  isAgent: boolean;
  isSandbox: boolean;
  isJson: boolean;
  isAffected: boolean;
  allowUntested: boolean;
  filterPattern?: string;
  baseRef?: string;
  failOnRaw?: VulnerabilitySeverity;
  formatRaw?: string;
  outputFile?: string;
  urlVal?: string;
  tokenVal?: string;
  workspaceVal?: string;
  branchVal?: string;
  allowScripts?: string[];
  getFlagVal: (flag: string, short?: string) => string | undefined;
}

const FLAG_NAMES_WITH_VALUES = new Set([
  "--filter",
  "--base",
  "--fail-on",
  "--format",
  "--output",
  "-o",
  "--url",
  "-u",
  "--token",
  "-t",
  "--workspace",
  "-w",
  "--team",
  "--branch",
  "-b",
  "--allow-scripts",
  "--client",
  "--clients",
]);

export function parseCliContext(args: string[]): CliContext {
  const getFlagVal = (flag: string, short?: string): string | undefined => {
    const idx = args.indexOf(flag);
    if (idx !== -1 && args[idx + 1]) return args[idx + 1];
    if (short) {
      const sIdx = args.indexOf(short);
      if (sIdx !== -1 && args[sIdx + 1]) return args[sIdx + 1];
    }
    return undefined;
  };

  const isAgent = args.includes("--agent") || process.env.POLY_AGENT === "1";
  const allowScriptsRaw = getFlagVal("--allow-scripts");

  return {
    args,
    command: args[0].toLowerCase(),
    cwd: process.cwd(),
    positionalArgs: args
      .filter((arg, idx, arr) => !arg.startsWith("-") && !FLAG_NAMES_WITH_VALUES.has(arr[idx - 1]))
      .slice(1),
    isDev: args.includes("-D") || args.includes("--dev"),
    isAll: args.includes("--all"),
    isFrozen: args.includes("--frozen"),
    isVerify: args.includes("--verify") || args.includes("--check"),
    isSilent: args.includes("-s") || args.includes("--silent"),
    isAgent,
    isSandbox: args.includes("--sandbox") || isAgent,
    isJson: args.includes("--json") || isAgent,
    isAffected: args.includes("--affected"),
    allowUntested:
      args.includes("--allow-untested") ||
      args.includes("--no-quarantine") ||
      process.env.POLY_ALLOW_UNTESTED === "1",
    filterPattern: getFlagVal("--filter"),
    baseRef: getFlagVal("--base"),
    failOnRaw: getFlagVal("--fail-on")?.toUpperCase() as VulnerabilitySeverity | undefined,
    formatRaw: getFlagVal("--format")?.toLowerCase(),
    outputFile: getFlagVal("--output", "-o"),
    urlVal: getFlagVal("--url", "-u"),
    tokenVal: getFlagVal("--token", "-t"),
    workspaceVal: getFlagVal("--workspace", "-w") || getFlagVal("--team"),
    branchVal: getFlagVal("--branch", "-b"),
    allowScripts: allowScriptsRaw ? allowScriptsRaw.split(",").map((s) => s.trim()) : undefined,
    getFlagVal,
  };
}

export async function handleCliError(err: unknown, ctx: CliContext): Promise<never> {
  const isFirewallBlock = err instanceof Error && err.name === "FirewallBlockError";
  if (ctx.isAgent || ctx.isJson) {
    if (isFirewallBlock) {
      const fwErr = err as FirewallBlockError;
      console.log(
        JSON.stringify({
          status: "error",
          error: {
            code: fwErr.code,
            message: fwErr.message,
            package: fwErr.package,
            version: fwErr.version,
            detected_license: fwErr.detectedLicense,
            age_hours: fwErr.ageHours !== undefined ? Number(fwErr.ageHours.toFixed(2)) : undefined,
            quarantine_hours: fwErr.quarantineHours,
            rollback_version: fwErr.rollbackVersion,
            remediation: fwErr.remediation,
          },
        }),
      );
      process.exit(1);
    }
    const genericCode =
      typeof (err as Record<string, unknown>)?.code === "string"
        ? ((err as Record<string, unknown>).code as string)
        : "COMMAND_FAILED";
    console.log(
      JSON.stringify({
        status: "error",
        code: genericCode,
        message: (err as Error).message,
      }),
    );
    process.exit(1);
  }

  if (isFirewallBlock) {
    const fwErr = err as FirewallBlockError;
    const fwLabel =
      fwErr.code === "LICENSE_VIOLATION"
        ? "License Compliance Violation"
        : fwErr.code === "REGISTRY_UNAVAILABLE"
          ? "Registry Verification Unavailable"
          : "Quarantine Cooldown Violation";
    console.error(`\n\x1b[31m⛔ [poly:firewall] ${fwLabel}\x1b[0m`);
    console.error(`  • Package: ${fwErr.package}${fwErr.version ? `@${fwErr.version}` : ""}`);
    if (fwErr.detectedLicense) {
      console.error(`  • License: ${fwErr.detectedLicense}`);
    }
    if (fwErr.ageHours !== undefined) {
      console.error(
        `  • Publish Age: ${fwErr.ageHours.toFixed(1)}h (quarantine threshold: ${fwErr.quarantineHours}h)`,
      );
    }
    console.error(`  • Reason: ${fwErr.message}`);
    console.error(`  💡 \x1b[33mRemediation:\x1b[0m ${fwErr.remediation}\n`);
    process.exit(1);
  }

  const { logError } = await import("../ui/reporter.js");
  logError((err as Error).message);
  process.exit(1);
}

/**
 * Shared CLI handler for `poly setup-mcp`, `poly init --mcp`, and `poly mcp install`.
 */
export async function runMcpSetupCli(options: {
  cwd: string;
  clientFilter?: string;
  dryRun?: boolean;
  isJsonOutput: boolean;
  headerMessage: string;
  successMessage: string;
}): Promise<void> {
  const { resolveMcpClientSelection, setupMcpClients } = await import("../mcp/index.js");
  const { logHeader, logSuccess } = await import("../ui/reporter.js");
  const clients = resolveMcpClientSelection(options.clientFilter);
  if (options.dryRun && options.clientFilter?.trim().toLowerCase() !== "zed") {
    const error = "Use --client zed with --dry-run to preview Zed settings.";
    if (options.isJsonOutput) console.log(JSON.stringify({ success: false, error }, null, 2));
    else console.error(error);
    process.exitCode = 1;
    return;
  }
  const res = setupMcpClients(options.cwd, { clients, dryRun: options.dryRun });
  if (options.dryRun && !res.success) process.exitCode = 1;

  if (options.isJsonOutput) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  logHeader(options.dryRun ? "Zed settings preview" : options.headerMessage);
  for (const target of res.targets) {
    if (target.preview !== undefined) {
      console.log(`  ${target.path}\n${target.preview || "No changes needed."}`);
    } else if (target.status === "created" || target.status === "updated") {
      console.log(
        `  \x1b[32m✔\x1b[0m \x1b[1m${target.displayName}\x1b[0m: ${target.status} \x1b[36m${target.path}\x1b[0m`,
      );
    } else if (target.error) {
      console.log(
        `  \x1b[33m▲\x1b[0m \x1b[1m${target.displayName}\x1b[0m: skipped (${target.error})`,
      );
    }
  }
  if (!options.dryRun) logSuccess(options.successMessage);
}
