import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { POLY_VERSION } from "../version.js";
import { getZedConfigPath, installZedConfig } from "./zed.js";

export interface McpClientConfig {
  mcpServers: Record<
    string,
    {
      command: string;
      args: string[];
      env?: Record<string, string>;
    }
  >;
}

export type McpClientId =
  | "claude_code"
  | "claude_desktop"
  | "cursor_workspace"
  | "cursor_global"
  | "windsurf_workspace"
  | "windsurf_global"
  | "cline"
  | "copilot"
  | "codex"
  | "antigravity"
  | "zed";

export interface McpTargetInstallResult {
  client: McpClientId;
  displayName: string;
  path: string;
  status: "created" | "updated" | "skipped";
  error?: string;
  preview?: string;
}

export interface McpSetupOptions {
  clients?: McpClientId[];
  customClaudePath?: string;
  customCursorPath?: string;
  customWindsurfPath?: string;
  customPaths?: Partial<Record<McpClientId, string>>;
  dryRun?: boolean;
}

/**
 * Generates ready-to-use MCP client configuration snippet.
 */
export function generateMcpConfig(): McpClientConfig {
  return {
    mcpServers: {
      poly: {
        command: "poly",
        args: ["mcp"],
      },
    },
  };
}

/**
 * Returns platform-specific Claude Desktop config path.
 */
export function getClaudeDesktopConfigPath(): string {
  const home = os.homedir();
  switch (process.platform) {
    case "darwin":
      return path.join(
        home,
        "Library",
        "Application Support",
        "Claude",
        "claude_desktop_config.json",
      );
    case "win32":
      return path.join(
        process.env.APPDATA || path.join(home, "AppData", "Roaming"),
        "Claude",
        "claude_desktop_config.json",
      );
    default:
      return path.join(home, ".config", "Claude", "claude_desktop_config.json");
  }
}

/**
 * Returns Cursor global configuration path.
 */
export function getCursorGlobalConfigPath(): string {
  return path.join(os.homedir(), ".cursor", "mcp.json");
}

/**
 * Returns Windsurf global configuration path.
 */
export function getWindsurfGlobalConfigPath(): string {
  return path.join(os.homedir(), ".codeium", "windsurf", "mcp_config.json");
}

/**
 * Returns VS Code Cline extension MCP settings file path.
 */
export function getClineConfigPath(): string {
  const home = os.homedir();
  const rel = [
    "User",
    "globalStorage",
    "saoudrizwan.claude-dev",
    "settings",
    "cline_mcp_settings.json",
  ];
  switch (process.platform) {
    case "darwin":
      return path.join(home, "Library", "Application Support", "Code", ...rel);
    case "win32":
      return path.join(
        process.env.APPDATA || path.join(home, "AppData", "Roaming"),
        "Code",
        ...rel,
      );
    default:
      return path.join(home, ".config", "Code", ...rel);
  }
}

/**
 * Returns OpenAI Codex CLI configuration path (`~/.codex/config.toml`).
 */
export function getCodexConfigPath(): string {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  return path.join(codexHome, "config.toml");
}

/**
 * Returns Google Antigravity global MCP configuration path (`~/.gemini/antigravity/mcp_config.json`).
 */
export function getAntigravityConfigPath(): string {
  return path.join(os.homedir(), ".gemini", "antigravity", "mcp_config.json");
}

/**
 * Safely injects the poly MCP server configuration into a JSON config file (`mcpServers` or VS Code `servers`).
 * Preserves all existing servers and unrelated keys.
 */
function injectPolyIntoJsonConfig(
  filePath: string,
  client: McpClientId,
  displayName: string,
  rootKey: "mcpServers" | "servers" = "mcpServers",
): McpTargetInstallResult {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    let existingData: Record<string, unknown> = {};
    const exists = fs.existsSync(filePath);

    if (exists) {
      try {
        const raw = fs.readFileSync(filePath, "utf-8");
        existingData = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        existingData = {};
      }
    }

    if (!existingData[rootKey] || typeof existingData[rootKey] !== "object") {
      existingData[rootKey] = {};
    }

    const serversMap = existingData[rootKey] as Record<string, unknown>;
    serversMap.poly =
      rootKey === "servers"
        ? {
            type: "stdio",
            command: "poly",
            args: ["mcp"],
          }
        : {
            command: "poly",
            args: ["mcp"],
          };

    fs.writeFileSync(filePath, `${JSON.stringify(existingData, null, 2)}\n`, "utf-8");

    return {
      client,
      displayName,
      path: filePath,
      status: exists ? "updated" : "created",
    };
  } catch (err) {
    return {
      client,
      displayName,
      path: filePath,
      status: "skipped",
      error: (err as Error).message,
    };
  }
}

/**
 * Safely injects `[mcp_servers.poly]` into OpenAI Codex CLI's `config.toml` while preserving existing TOML settings.
 */
function injectPolyIntoCodexToml(
  filePath: string,
  client: McpClientId,
  displayName: string,
): McpTargetInstallResult {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const exists = fs.existsSync(filePath);
    const existing = exists ? fs.readFileSync(filePath, "utf-8") : "";
    const block = `[mcp_servers.poly]\ncommand = "poly"\nargs = ["mcp"]\n`;

    let nextContent: string;
    const sectionHeader = /^\[mcp_servers\.poly\]\r?\n?/m;
    const match = sectionHeader.exec(existing);
    if (match) {
      const start = match.index;
      const afterHeader = start + match[0].length;
      const nextTableOffset = existing.slice(afterHeader).search(/^\[/m);
      const end = nextTableOffset === -1 ? existing.length : afterHeader + nextTableOffset;
      nextContent = `${existing.slice(0, start)}${block}${nextTableOffset === -1 ? "" : `\n${existing.slice(end).trimStart()}`}`;
    } else if (!existing.trim()) {
      nextContent = block;
    } else {
      nextContent = `${existing.trimEnd()}\n\n${block}`;
    }

    fs.writeFileSync(filePath, nextContent, "utf-8");
    return {
      client,
      displayName,
      path: filePath,
      status: exists ? "updated" : "created",
    };
  } catch (err) {
    return {
      client,
      displayName,
      path: filePath,
      status: "skipped",
      error: (err as Error).message,
    };
  }
}

const LEGACY_MCP_CLIENTS: McpClientId[] = [
  "claude_desktop",
  "cursor_workspace",
  "cursor_global",
  "windsurf_workspace",
  "windsurf_global",
];

const ALL_MCP_CLIENTS: McpClientId[] = [
  "claude_code",
  "claude_desktop",
  "cursor_workspace",
  "cursor_global",
  "windsurf_workspace",
  "windsurf_global",
  "cline",
  "copilot",
  "codex",
  "antigravity",
];

interface ClientDescriptor {
  displayName: string;
  resolvePath: (cwd: string, options?: McpSetupOptions) => string;
  apply: (filePath: string, dryRun?: boolean) => McpTargetInstallResult;
}

const CLIENT_REGISTRY: Record<McpClientId, ClientDescriptor> = {
  claude_code: {
    displayName: "Claude Code (.mcp.json)",
    resolvePath: (cwd, opts) => opts?.customPaths?.claude_code || path.join(cwd, ".mcp.json"),
    apply: (p) => injectPolyIntoJsonConfig(p, "claude_code", "Claude Code (.mcp.json)"),
  },
  claude_desktop: {
    displayName: "Claude Desktop",
    resolvePath: (_cwd, opts) =>
      opts?.customPaths?.claude_desktop || opts?.customClaudePath || getClaudeDesktopConfigPath(),
    apply: (p) => injectPolyIntoJsonConfig(p, "claude_desktop", "Claude Desktop"),
  },
  cursor_workspace: {
    displayName: "Cursor (Workspace)",
    resolvePath: (cwd, opts) =>
      opts?.customPaths?.cursor_workspace || path.join(cwd, ".cursor", "mcp.json"),
    apply: (p) => injectPolyIntoJsonConfig(p, "cursor_workspace", "Cursor (Workspace)"),
  },
  cursor_global: {
    displayName: "Cursor (Global)",
    resolvePath: (_cwd, opts) =>
      opts?.customPaths?.cursor_global || opts?.customCursorPath || getCursorGlobalConfigPath(),
    apply: (p) => injectPolyIntoJsonConfig(p, "cursor_global", "Cursor (Global)"),
  },
  windsurf_workspace: {
    displayName: "Windsurf (Workspace)",
    resolvePath: (cwd, opts) =>
      opts?.customPaths?.windsurf_workspace || path.join(cwd, ".windsurf", "mcp.json"),
    apply: (p) => injectPolyIntoJsonConfig(p, "windsurf_workspace", "Windsurf (Workspace)"),
  },
  windsurf_global: {
    displayName: "Windsurf (Global)",
    resolvePath: (_cwd, opts) =>
      opts?.customPaths?.windsurf_global ||
      opts?.customWindsurfPath ||
      getWindsurfGlobalConfigPath(),
    apply: (p) => injectPolyIntoJsonConfig(p, "windsurf_global", "Windsurf (Global)"),
  },
  cline: {
    displayName: "Cline (VS Code)",
    resolvePath: (_cwd, opts) => opts?.customPaths?.cline || getClineConfigPath(),
    apply: (p) => injectPolyIntoJsonConfig(p, "cline", "Cline (VS Code)"),
  },
  copilot: {
    displayName: "GitHub Copilot (.vscode/mcp.json)",
    resolvePath: (cwd, opts) => opts?.customPaths?.copilot || path.join(cwd, ".vscode", "mcp.json"),
    apply: (p) =>
      injectPolyIntoJsonConfig(p, "copilot", "GitHub Copilot (.vscode/mcp.json)", "servers"),
  },
  codex: {
    displayName: "OpenAI Codex (config.toml)",
    resolvePath: (_cwd, opts) => opts?.customPaths?.codex || getCodexConfigPath(),
    apply: (p) => injectPolyIntoCodexToml(p, "codex", "OpenAI Codex (config.toml)"),
  },
  antigravity: {
    displayName: "Antigravity (mcp_config.json)",
    resolvePath: (_cwd, opts) => opts?.customPaths?.antigravity || getAntigravityConfigPath(),
    apply: (p) => injectPolyIntoJsonConfig(p, "antigravity", "Antigravity (mcp_config.json)"),
  },
  zed: {
    displayName: "Zed (settings.json)",
    resolvePath: (_cwd, opts) => opts?.customPaths?.zed || getZedConfigPath(),
    apply: installZedConfig,
  },
};

const CLIENT_ALIASES: Record<string, McpClientId[]> = {
  claude: ["claude_code", "claude_desktop"],
  "claude-code": ["claude_code"],
  claude_code: ["claude_code"],
  "claude-desktop": ["claude_desktop"],
  claude_desktop: ["claude_desktop"],
  cursor: ["cursor_workspace", "cursor_global"],
  cursor_workspace: ["cursor_workspace"],
  cursor_global: ["cursor_global"],
  windsurf: ["windsurf_workspace", "windsurf_global"],
  windsurf_workspace: ["windsurf_workspace"],
  windsurf_global: ["windsurf_global"],
  cline: ["cline"],
  copilot: ["copilot"],
  codex: ["codex"],
  antigravity: ["antigravity"],
  zed: ["zed"],
};

/**
 * Resolves comma-separated client names or friendly aliases into canonical McpClientId entries.
 */
export function resolveMcpClientSelection(raw?: string): McpClientId[] | undefined {
  if (!raw || raw.trim() === "" || raw.trim().toLowerCase() === "all") {
    return undefined;
  }
  const selected = new Set<McpClientId>();
  for (const part of raw.split(",")) {
    const key = part.trim().toLowerCase();
    const mapped = CLIENT_ALIASES[key];
    if (mapped) {
      for (const id of mapped) selected.add(id);
    }
  }
  return selected.size > 0 ? Array.from(selected) : undefined;
}

/**
 * Automatically detects and configures Poly's MCP server across Claude Code, Claude Desktop,
 * Cursor, Windsurf, Cline, GitHub Copilot, OpenAI Codex, and Antigravity.
 */
export function setupMcpClients(
  workspaceDir: string = process.cwd(),
  options?: McpSetupOptions,
): { success: boolean; targets: McpTargetInstallResult[] } {
  const cwd = path.resolve(workspaceDir);
  const selectedIds = options?.clients?.length
    ? options.clients
    : [
        ...ALL_MCP_CLIENTS,
        ...(fs.existsSync(CLIENT_REGISTRY.zed.resolvePath(cwd, options)) ? ["zed" as const] : []),
      ];
  const results = selectedIds.map((id) => {
    const desc = CLIENT_REGISTRY[id];
    const targetPath = desc.resolvePath(cwd, options);
    if (options?.dryRun && id !== "zed") {
      return {
        client: id,
        displayName: desc.displayName,
        path: targetPath,
        status: "skipped" as const,
        error: "Dry-run preview is available for Zed.",
      };
    }
    return desc.apply(targetPath, options?.dryRun);
  });

  const hasSuccess = results.some((r) => r.status === "created" || r.status === "updated");
  return { success: hasSuccess, targets: results };
}

/**
 * Backwards-compatible MCP installer targeting Claude Desktop, Cursor, and Windsurf by default
 * (or filtered/extended via `options.clients`).
 */
export function installMcpConfig(
  workspaceDir: string = process.cwd(),
  options?: McpSetupOptions,
): { success: boolean; targets: McpTargetInstallResult[] } {
  return setupMcpClients(workspaceDir, {
    ...options,
    clients: options?.clients ?? LEGACY_MCP_CLIENTS,
  });
}

/**
 * Generates comprehensive CLAUDE.md guidelines for Anthropic Claude Code & Claude Desktop.
 */
export function generateClaudeMd(): string {
  return `# CLAUDE.md — Polyglot Repository Guidelines (poly v${POLY_VERSION})

This repository is managed by **Poly** (\`poly\`), the universal polyglot package manager and orchestrator supporting **60 built-in ecosystems** across Languages, Containers, IaC, Reproducible Builds, Editors, MCP Registries, Game Engines, and OS Package Managers.

## Critical Rules for Autonomous Coding Agents:
1. **Never guess or invoke native package managers directly**:
   - ❌ Do NOT run \`npm install\`, \`pnpm add\`, \`yarn add\`, \`pip install\`, \`uv add\`, \`cargo add\`, or raw container/IaC package writes in subdirectories.
   - ✔ ALWAYS use \`poly add --agent\`, \`poly remove\`, and \`poly sync\`.

2. **Package Management Commands (Token-Saving & Sandboxed)**:
   - **Add Dependency**: \`poly add <ecosystem>:<package>\` (use \`--agent\` for token savings & sandboxing)
     - Node.js / JSR / Expo: \`poly add --agent npm:zod\`, \`poly add --agent expo:expo-camera\`
     - Python / R / Bioconductor: \`poly add --agent pypi:fastapi\`, \`poly add --agent bioc:DESeq2\`
     - Rust / Go / Zig / Nim / OCaml / D / Fortran: \`poly add --agent cargo:tokio\`, \`poly add --agent go:github.com/gin-gonic/gin\`, \`poly add --agent zig:mitchellh/libxev@0.2.0\`
     - JVM / Android / Clojure: \`poly add --agent gradle:androidx.core:core-ktx@1.13.1\`, \`poly add --agent clojars:metosin/reitit@0.7.2\`
     - Containers & Cloud / IaC: \`poly add --agent docker:nginx@1.27.3\`, \`poly add --agent terraform:hashicorp/aws@5.75.0\`, \`poly add --agent helm:bitnami/redis@20.2.1\`
     - Reproducible Builds & Systems: \`poly add --agent bcr:rules_go@0.50.1\`, \`poly add --agent nix:NixOS/nixpkgs\`, \`poly add --agent homebrew:ripgrep\`
     - Editors, MCP & Game Engines: \`poly add --agent vscode:biomejs.biome\`, \`poly add --agent mcp:@ritualdev-lab/agentshield\`, \`poly add --agent openupm:com.cysharp.unitask@2.5.10\`
   - **Supply-Chain Sandboxing**: \`poly add --agent\` automatically neutralizes malicious postinstall lifecycle scripts (\`--ignore-scripts\`).
   - **Dev Dependency**: Add \`-D\` or \`--dev\` (e.g. \`poly add --agent npm:vitest -D\`)
   - **Remove Dependency**: \`poly remove <package>\`
   - **Synchronize Monorepo**: \`poly sync\` or \`poly install --agent\`

3. **Task & Test Orchestration**:
   - Run dev matrix: \`poly dev\` (parallel microservice execution with colored streaming)
   - Run tests: \`poly test\` (orchestrates unit test suites across all stack members)
   - Run tasks: \`poly run build\`, \`poly run dev\`, \`poly run <task>\`

4. **Token-Efficient Inspection (--agent / --json Mode)**:
   - When inspecting workspace state, always use structured \`--json\` flags to save ~80% context tokens:
     - \`poly detect --json\`: Inspect detected project ecosystems and manifests.
     - \`poly list --json\`: List all workspace members and direct dependencies.
     - \`poly audit --json\`: Concise OSV security vulnerability report (including Debian/Alpine/RPM/Arch/Bioconductor).
     - \`poly outdated --json\`: High-speed concurrent registry outdated scan across 60 ecosystems.

5. **Security & Drift Verification**:
   - Scan vulnerabilities: \`poly audit --fail-on high\`
   - Check composite lockfile drift: \`poly lock --verify\`
   - Automated CVE remediation: \`poly fix\`
`;
}

/**
 * Generates root .cursorrules for standard Cursor IDE agents.
 */
export function generateCursorRulesRoot(): string {
  return `# Universal Polyglot Package Management Rules (poly v${POLY_VERSION} — 60 Ecosystems)

When working in this repository, always use \`poly\` instead of guessing subfolder package managers:

1. Package Management (Token-Saving & Sandboxed):
   - Add packages: \`poly add --agent npm:<pkg>\`, \`poly add --agent pypi:<pkg>\`, \`poly add --agent cargo:<pkg>\`, \`poly add --agent go:<pkg>\`, \`poly add --agent zig:<pkg>\`, \`poly add --agent terraform:<provider>\`, \`poly add --agent docker:<image>\`, \`poly add --agent bcr:<module>\`, \`poly add --agent homebrew:<pkg>\`
   - Alternatively: \`poly agent add <purl>\` (neutralizes untrusted lifecycle scripts with --ignore-scripts)
   - Dev dependencies: \`poly add --agent <pkg> -D\`
   - Remove packages: \`poly remove <pkg>\`
   - Synchronize workspace: \`poly sync\` or \`poly install --agent\`

2. Testing & Running:
   - Run dev matrix: \`poly dev\`
   - Run test suites: \`poly test\`
   - Run cross-stack tasks: \`poly run <task>\`

3. Context-Saving Inspection:
   - Inspect workspace: \`poly list --json\`
   - Detect environments: \`poly detect --json\`
   - Audit security: \`poly audit --json\`
   - Outdated packages: \`poly outdated --json\`

4. Guardrails:
   - Never run raw \`pip install\`, \`npm install\`, or \`cargo add\` directly in subdirectories.
   - Always prefer \`--agent\` or \`--json\` mode to avoid consuming excessive LLM context tokens.
`;
}

/**
 * Generates Cursor rule (.cursor/rules/poly.mdc) for AI coding assistants.
 */
export function generateCursorRule(): string {
  return `---
description: Universal Polyglot Package Management Rules (poly v${POLY_VERSION} — 60 Ecosystems)
globs: ["**/package.json", "**/pyproject.toml", "**/Cargo.toml", "**/go.mod", "**/build.zig.zon", "**/MODULE.bazel", "**/flake.nix", "**/Dockerfile", "**/Chart.yaml", "**/*.tf", "**/Brewfile", "**/.mcp.json", "**/poly.toml"]
---

# Polyglot Package Management Guidelines

When adding, removing, or synchronizing dependencies across any of the 60 supported ecosystems in this repository, ALWAYS use the \`poly\` universal CLI orchestrator.

## Rules:
1. **Never guess or invoke native package managers directly** (\`pip\`, \`npm\`, \`cargo\`, \`yarn\`, \`pnpm\`, \`zig\`, \`terraform\`, \`helm\`) when adding or removing packages.
2. **Adding Dependencies**:
   - Node.js / Expo: \`poly add npm:<package>\` (e.g. \`poly add npm:zod\`)
   - Python / Bioconductor: \`poly add pypi:<package>\` (e.g. \`poly add pypi:fastapi\`)
   - Rust / Go / Zig: \`poly add cargo:<crate>\`, \`poly add go:<module>\`, \`poly add zig:<owner/repo>@<ver>\`
   - Cloud / IaC / Containers / Nix / Bazel: \`poly add docker:<image>@<tag>\`, \`poly add terraform:<provider>@<ver>\`, \`poly add helm:<chart>\`, \`poly add bcr:<module>\`, \`poly add nix:<input>\`
   - Dev Dependencies: pass \`-D\` or \`--dev\` (e.g. \`poly add npm:vitest -D\`)
3. **Removing Dependencies**:
   - \`poly remove <package>\`
4. **Synchronizing Monorepos**:
   - Run \`poly sync\` or \`poly install\` to synchronize all workspace members in parallel.
5. **Testing & Execution**:
   - Run tests: \`poly test\`
   - Run tasks: \`poly run <task>\`
6. **Token-Efficient Inspection Mode**:
   - Use \`poly list --json\` and \`poly detect --json\` for concise, structured state.
7. **Security & Compliance Auditing**:
   - Run \`poly audit\` to verify vulnerability-free dependencies.
   - Run \`poly lock --verify\` to check for supply-chain drift.
`;
}

/**
 * Writes IDE extension and agent configuration files into the project.
 */
export function setupIdeIntegration(
  workspaceDir: string,
  target: "cursor" | "claude" | "all" = "all",
): { createdFiles: string[] } {
  const createdFiles: string[] = [];
  const cwd = path.resolve(workspaceDir);

  if (target === "cursor" || target === "all") {
    // 1. .cursor/mcp.json
    const cursorDir = path.join(cwd, ".cursor");
    if (!fs.existsSync(cursorDir)) fs.mkdirSync(cursorDir, { recursive: true });

    const mcpJsonPath = path.join(cursorDir, "mcp.json");
    fs.writeFileSync(mcpJsonPath, `${JSON.stringify(generateMcpConfig(), null, 2)}\n`, "utf-8");
    createdFiles.push(mcpJsonPath);

    // 2. .cursor/rules/poly.mdc
    const rulesDir = path.join(cursorDir, "rules");
    if (!fs.existsSync(rulesDir)) fs.mkdirSync(rulesDir, { recursive: true });

    const rulePath = path.join(rulesDir, "poly.mdc");
    fs.writeFileSync(rulePath, generateCursorRule(), "utf-8");
    createdFiles.push(rulePath);

    // 3. .cursorrules (Root format)
    const rootCursorRulesPath = path.join(cwd, ".cursorrules");
    fs.writeFileSync(rootCursorRulesPath, generateCursorRulesRoot(), "utf-8");
    createdFiles.push(rootCursorRulesPath);
  }

  if (target === "claude" || target === "all") {
    // 4. CLAUDE.md
    const claudeMdPath = path.join(cwd, "CLAUDE.md");
    fs.writeFileSync(claudeMdPath, generateClaudeMd(), "utf-8");
    createdFiles.push(claudeMdPath);

    // 5. Claude desktop config snippet file
    const claudePath = path.join(cwd, "claude_mcp_config.json");
    fs.writeFileSync(claudePath, `${JSON.stringify(generateMcpConfig(), null, 2)}\n`, "utf-8");
    createdFiles.push(claudePath);
  }

  return { createdFiles };
}
