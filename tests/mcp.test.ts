import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  generateClaudeMd,
  generateCursorRule,
  generateCursorRulesRoot,
  generateMcpConfig,
  installMcpConfig,
  resolveMcpClientSelection,
  setupIdeIntegration,
  setupMcpClients,
} from "../src/mcp/config.js";
import { handleToolCall } from "../src/mcp/handlers.js";
import { handleResourceRead, POLY_MCP_RESOURCES } from "../src/mcp/resources.js";
import { PolyMcpServer } from "../src/mcp/server.js";
import type { POLY_MCP_TOOLS } from "../src/mcp/tools.js";

test("MCP Protocol - Server Lifecycle & Methods", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-mcp-test-"));
  const server = new PolyMcpServer(tmpDir);

  await t.test("handles initialize request with MCP capabilities", async () => {
    const res = await server.handleRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    });

    assert.equal(res?.id, 1);
    assert.equal(res?.error, undefined);
    const result = res?.result as {
      serverInfo: { name: string; version: string };
      capabilities: { tools: Record<string, unknown>; resources: Record<string, unknown> };
    };
    assert.equal(result.serverInfo.name, "poly-mcp");
    assert.ok(result.capabilities.tools);
    assert.ok(result.capabilities.resources);
  });

  await t.test("handles ping request", async () => {
    const res = await server.handleRequest({
      jsonrpc: "2.0",
      id: "test-ping",
      method: "ping",
    });

    assert.equal(res?.id, "test-ping");
    assert.deepEqual(res?.result, {});
  });

  await t.test("ignores notifications without returning a response", async () => {
    const res = await server.handleRequest({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });

    assert.equal(res, null);
  });

  await t.test("lists all registered MCP tools", async () => {
    const res = await server.handleRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });

    assert.equal(res?.id, 2);
    const result = res?.result as { tools: typeof POLY_MCP_TOOLS };
    assert.ok(result.tools.length >= 7);
    const toolNames = result.tools.map((t) => t.name);
    assert.ok(toolNames.includes("poly_detect_workspace"));
    assert.ok(toolNames.includes("poly_resolve_package"));
    assert.ok(toolNames.includes("poly_add_dependency"));
    assert.ok(toolNames.includes("poly_remove_dependency"));
    assert.ok(toolNames.includes("poly_sync_workspace"));
    assert.ok(toolNames.includes("poly_audit_security"));
    assert.ok(toolNames.includes("poly_verify_lock"));
    assert.ok(toolNames.includes("poly_fix_vulnerabilities"));
    assert.ok(toolNames.includes("poly_update_dependency"));
    assert.ok(toolNames.includes("poly_doctor"));
    assert.ok(toolNames.includes("poly_generate_docker"));
    assert.ok(toolNames.includes("poly_generate_attestation"));
    assert.ok(toolNames.includes("poly_evaluate_policy"));
  });

  await t.test("returns -32601 error for unknown methods", async () => {
    const res = await server.handleRequest({
      jsonrpc: "2.0",
      id: 99,
      method: "nonExistentMethod",
    });

    assert.equal(res?.id, 99);
    assert.equal(res?.error?.code, -32601);
  });

  await t.test("rejects tools/call workspaceDir escaping server workspace root", async () => {
    const outsideDir = path.dirname(tmpDir);
    const res = await server.handleRequest({
      jsonrpc: "2.0",
      id: 100,
      method: "tools/call",
      params: {
        name: "poly_detect_workspace",
        arguments: { workspaceDir: outsideDir },
      },
    });

    const toolRes = res?.result as { isError?: boolean; content: Array<{ text: string }> };
    assert.equal(toolRes?.isError, true);
    assert.match(toolRes?.content[0]?.text ?? "", /Access denied: workspaceDir/);
  });

  await t.test("parses multi-line Content-Length framed JSON-RPC messages over stdio", async () => {
    const distCli = path.resolve("dist/cli.js");
    if (!fs.existsSync(distCli)) return;

    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [distCli, "mcp"], {
        cwd: tmpDir,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let out = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`Content-Length stdio framing timeout: out=${out}`));
      }, 6000);

      child.stdout.on("data", (d) => {
        out += d.toString();
        if (out.includes('"id":42')) {
          clearTimeout(timer);
          const parsed = JSON.parse(out.trim().split(/\r?\n/)[0]) as {
            id: number;
            result: unknown;
          };
          assert.equal(parsed.id, 42);
          child.once("close", () => resolve());
          child.kill();
        }
      });

      const payload = JSON.stringify({ jsonrpc: "2.0", id: 42, method: "ping" });
      const frame = `Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`;
      // Split across chunks to exercise incremental Buffer framing
      child.stdin.write(frame.slice(0, 12));
      setTimeout(() => child.stdin.write(frame.slice(12)), 20);
    });
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("MCP Tool Handlers - Execution & Inspection", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-mcp-tools-"));

  // Create mock polyglot workspace
  fs.writeFileSync(path.join(tmpDir, "poly.toml"), `[workspace]\nmembers = ["apps/*"]\n`);
  const appDir = path.join(tmpDir, "apps", "web");
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(
    path.join(appDir, "package.json"),
    JSON.stringify({ name: "web", version: "1.0.0" }),
  );

  await t.test("poly_detect_workspace discovers members and manifests", async () => {
    const res = await handleToolCall("poly_detect_workspace", { workspaceDir: tmpDir });
    assert.equal(res.isError, undefined);
    assert.equal(res.content.length, 1);

    const data = JSON.parse(res.content[0].text);
    assert.equal(data.membersCount, 1);
    assert.equal(data.members[0].ecosystem, "npm");
    assert.equal(data.members[0].manifestFile, "package.json");
  });

  await t.test("poly_resolve_package resolves shorthand and RFC PURLs", async () => {
    const res = await handleToolCall("poly_resolve_package", {
      package: "npm:zod@3.22.4",
      workspaceDir: tmpDir,
    });
    assert.equal(res.isError, undefined);
    const data = JSON.parse(res.content[0].text);
    assert.equal(data.resolvedSpec.name, "zod");
    assert.equal(data.resolvedSpec.ecosystem, "npm");
    assert.equal(data.resolvedSpec.version, "3.22.4");
  });

  await t.test("poly_verify_lock checks cryptographic lockfile state", async () => {
    const res = await handleToolCall("poly_verify_lock", { workspaceDir: tmpDir });
    assert.equal(res.isError, undefined);
    const data = JSON.parse(res.content[0].text);
    assert.ok(typeof data.isDrifted === "boolean");
  });

  await t.test("returns error for unknown tool call", async () => {
    const res = await handleToolCall("unknown_tool", {});
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /Unknown tool/);
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("MCP Resources - Workspace Introspection", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-mcp-resources-"));
  fs.writeFileSync(path.join(tmpDir, "poly.toml"), "[workspace]\nmembers = []\n");

  await t.test("lists workspace configuration and lockfile resources", () => {
    assert.equal(POLY_MCP_RESOURCES.length, 2);
    assert.equal(POLY_MCP_RESOURCES[0].uri, "poly://workspace/config");
    assert.equal(POLY_MCP_RESOURCES[1].uri, "poly://workspace/lock");
  });

  await t.test("reads poly.toml via resource URI", () => {
    const content = handleResourceRead("poly://workspace/config", tmpDir);
    assert.equal(content.uri, "poly://workspace/config");
    assert.match(content.text ?? "", /\[workspace\]/);
  });

  await t.test("throws error when resource URI is unknown or file missing", () => {
    assert.throws(() => handleResourceRead("poly://unknown", tmpDir), /Unknown resource URI/);
    assert.throws(
      () => handleResourceRead("poly://workspace/lock", tmpDir),
      /Composite lockfile 'poly.lock' not found/,
    );
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("IDE Extensions & AI Agent Configuration Generator", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-ide-test-"));

  await t.test("generates standard MCP client config snippet", () => {
    const config = generateMcpConfig();
    assert.equal(config.mcpServers.poly.command, "poly");
    assert.deepEqual(config.mcpServers.poly.args, ["mcp"]);
  });

  await t.test("generates Cursor rule with polyglot guidelines", () => {
    const rule = generateCursorRule();
    assert.match(rule, /Universal Polyglot Package Management Rules/);
    assert.match(rule, /poly add npm:<package>/);
    assert.match(rule, /poly add pypi:<package>/);
  });

  await t.test("generates root .cursorrules with clean instructions", () => {
    const rootRule = generateCursorRulesRoot();
    assert.match(rootRule, /poly add/);
    assert.match(rootRule, /poly test/);
    assert.match(rootRule, /poly list --json/);
  });

  await t.test("generates CLAUDE.md with autonomous coding agent rules", () => {
    const claudeMd = generateClaudeMd();
    assert.match(claudeMd, /CLAUDE\.md/);
    assert.match(claudeMd, /poly add <ecosystem>:<package>/);
    assert.match(claudeMd, /poly test/);
    assert.match(claudeMd, /poly detect --json/);
  });

  await t.test("sets up Cursor and Claude configuration files in project", () => {
    const res = setupIdeIntegration(tmpDir, "all");
    assert.equal(res.createdFiles.length, 5);

    const cursorMcpPath = path.join(tmpDir, ".cursor", "mcp.json");
    const cursorRulePath = path.join(tmpDir, ".cursor", "rules", "poly.mdc");
    const rootCursorRulePath = path.join(tmpDir, ".cursorrules");
    const claudeMdPath = path.join(tmpDir, "CLAUDE.md");
    const claudePath = path.join(tmpDir, "claude_mcp_config.json");

    assert.ok(fs.existsSync(cursorMcpPath));
    assert.ok(fs.existsSync(cursorRulePath));
    assert.ok(fs.existsSync(rootCursorRulePath));
    assert.ok(fs.existsSync(claudeMdPath));
    assert.ok(fs.existsSync(claudePath));

    const mcpJson = JSON.parse(fs.readFileSync(cursorMcpPath, "utf-8"));
    assert.equal(mcpJson.mcpServers.poly.command, "poly");
  });

  await t.test("installMcpConfig injects into Claude, Cursor, and Windsurf configs", () => {
    const customClaudePath = path.join(tmpDir, "claude_desktop_config.json");
    const customCursorPath = path.join(tmpDir, "global_cursor_mcp.json");
    const customWindsurfPath = path.join(tmpDir, "windsurf_mcp_config.json");

    // Pre-populate with existing server to ensure preservation
    fs.writeFileSync(
      customClaudePath,
      JSON.stringify({ mcpServers: { existingServer: { command: "node", args: ["server.js"] } } }),
      "utf-8",
    );

    const res = installMcpConfig(tmpDir, {
      customClaudePath,
      customCursorPath,
      customWindsurfPath,
    });

    assert.equal(res.success, true);
    assert.equal(res.targets.length, 5);

    // Verify Claude Desktop has both existing and poly server
    const claudeData = JSON.parse(fs.readFileSync(customClaudePath, "utf-8"));
    assert.ok(claudeData.mcpServers.existingServer);
    assert.equal(claudeData.mcpServers.poly.command, "poly");

    // Verify Cursor Workspace
    const cursorWsData = JSON.parse(
      fs.readFileSync(path.join(tmpDir, ".cursor", "mcp.json"), "utf-8"),
    );
    assert.equal(cursorWsData.mcpServers.poly.command, "poly");

    // Verify Windsurf
    const windsurfData = JSON.parse(fs.readFileSync(customWindsurfPath, "utf-8"));
    assert.equal(windsurfData.mcpServers.poly.command, "poly");
  });

  await t.test(
    "setupMcpClients wires Claude Code, Cursor, Windsurf, Cline, Copilot, Codex, and Antigravity",
    () => {
      const setupDir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-setup-mcp-"));
      try {
        const customPaths = {
          claude_desktop: path.join(setupDir, "custom-claude-desktop.json"),
          cursor_global: path.join(setupDir, "custom-cursor-global.json"),
          windsurf_global: path.join(setupDir, "custom-windsurf-global.json"),
          cline: path.join(setupDir, "cline_mcp_settings.json"),
          codex: path.join(setupDir, "codex-config.toml"),
          antigravity: path.join(setupDir, "antigravity-mcp.json"),
          zed: path.join(setupDir, "zed", "settings.json"),
        };

        // Pre-seed Copilot .vscode/mcp.json and Codex config.toml to verify non-destructive merge
        fs.mkdirSync(path.join(setupDir, ".vscode"), { recursive: true });
        fs.writeFileSync(
          path.join(setupDir, ".vscode", "mcp.json"),
          JSON.stringify({ servers: { existing: { type: "stdio", command: "foo", args: [] } } }),
          "utf-8",
        );
        fs.writeFileSync(
          customPaths.codex,
          'model = "o3"\n\n[mcp_servers.poly]\ncommand = "old"\n',
          "utf-8",
        );

        const res = setupMcpClients(setupDir, { customPaths });
        assert.equal(res.success, true);
        assert.equal(res.targets.length, 10);

        const claudeCodeJson = JSON.parse(
          fs.readFileSync(path.join(setupDir, ".mcp.json"), "utf-8"),
        );
        assert.equal(claudeCodeJson.mcpServers.poly.command, "poly");

        const copilotJson = JSON.parse(
          fs.readFileSync(path.join(setupDir, ".vscode", "mcp.json"), "utf-8"),
        );
        assert.equal(copilotJson.servers.existing.command, "foo");
        assert.equal(copilotJson.servers.poly.type, "stdio");
        assert.equal(copilotJson.servers.poly.command, "poly");

        const clineJson = JSON.parse(fs.readFileSync(customPaths.cline, "utf-8"));
        assert.equal(clineJson.mcpServers.poly.command, "poly");

        const antigravityJson = JSON.parse(fs.readFileSync(customPaths.antigravity, "utf-8"));
        assert.equal(antigravityJson.mcpServers.poly.command, "poly");

        const codexToml = fs.readFileSync(customPaths.codex, "utf-8");
        assert.match(codexToml, /model = "o3"/);
        assert.match(codexToml, /\[mcp_servers\.poly\]/);
        assert.match(codexToml, /command = "poly"/);
        assert.equal(codexToml.match(/\[mcp_servers\.poly\]/g)?.length, 1);

        const subset = resolveMcpClientSelection("claude-code,copilot,codex,antigravity");
        assert.deepEqual(subset, ["claude_code", "copilot", "codex", "antigravity"]);
      } finally {
        fs.rmSync(setupDir, { recursive: true, force: true });
      }
    },
  );

  await t.test("previews and installs Zed settings without losing JSONC settings", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poly-zed-"));
    try {
      const settings = path.join(dir, "zed", "settings.json");
      const clients = resolveMcpClientSelection("zed");
      assert.deepEqual(clients, ["zed"]);
      const options = { clients, customPaths: { zed: settings } };

      const missing = setupMcpClients(dir, { ...options, dryRun: true }).targets[0];
      assert.equal(missing?.status, "created");
      assert.match(missing?.preview ?? "", /\+ context_servers\.poly\.args = \["mcp"\]/);
      assert.equal(fs.existsSync(path.dirname(settings)), false);

      assert.equal(setupMcpClients(dir, options).targets[0]?.status, "created");
      assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), {
        context_servers: { poly: { command: "poly", args: ["mcp"] } },
      });

      const config = [
        "{",
        "  // Keep this local preference.",
        '  "theme": "Dark",',
        '  "context_servers": {',
        '    "other": { "url": "https://example.test/mcp/*literal*/" },',
        '    "poly": {',
        '      "command": "old-poly",',
        '      "args": ["start"],',
        '      "enabled": false,',
        "    },",
        "  },",
        "}",
        "",
      ].join("\r\n");
      fs.writeFileSync(settings, config);
      const changed = setupMcpClients(dir, { ...options, dryRun: true }).targets[0];
      assert.equal(changed?.status, "updated");
      assert.match(changed?.preview ?? "", /- context_servers\.poly\.command = "old-poly"/);
      assert.match(changed?.preview ?? "", /\+ context_servers\.poly\.command = "poly"/);
      assert.equal(fs.readFileSync(settings, "utf8"), config);

      assert.equal(setupMcpClients(dir, options).success, true);
      const result = fs.readFileSync(settings, "utf8");
      assert.match(result, /\/\/ Keep this local preference\./);
      assert.match(result, /"theme": "Dark"/);
      assert.ok(result.includes('"other": { "url": "https://example.test/mcp/*literal*/" }'));
      assert.match(result, /"enabled": false/);
      assert.match(result, /"command": "poly"/);
      assert.equal(result.replaceAll("\r\n", "").includes("\n"), false);
      assert.equal(setupMcpClients(dir, { ...options, dryRun: true }).targets[0]?.preview, "");
      assert.equal(setupMcpClients(dir, options).success, true);
      assert.equal(fs.readFileSync(settings, "utf8"), result);

      for (const invalid of [
        '{ "theme":',
        '{"context_servers":[]}',
        '{"context_servers":{"poly":{"url":"https://example.test"}}}',
      ]) {
        fs.writeFileSync(settings, invalid);
        assert.equal(setupMcpClients(dir, options).success, false);
        assert.equal(fs.readFileSync(settings, "utf8"), invalid);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
