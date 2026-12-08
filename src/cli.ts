#!/usr/bin/env node

import { HELP_TEXT, VERSION, handleCliError, parseCliContext } from "./cli/helpers.js";

const PACKAGE_COMMANDS = new Set([
  "add",
  "try",
  "x",
  "remove",
  "rm",
  "install",
  "sync",
  "i",
  "outdated",
  "upgrade",
  "update",
  "up",
  "which",
]);

const WORKSPACE_COMMANDS = new Set([
  "dev",
  "run",
  "test",
  "detect",
  "list",
  "ls",
  "lock",
  "login",
  "logout",
  "whoami",
  "cache",
  "registry",
  "doctor",
  "init",
  "setup-mcp",
  "completion",
  "__complete",
]);

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(HELP_TEXT);
    process.exit(0);
  }

  if (args.includes("-v") || args.includes("--version")) {
    console.log(`poly v${VERSION}`);
    process.exit(0);
  }

  const ctx = parseCliContext(args);

  try {
    let handled = false;
    if (PACKAGE_COMMANDS.has(ctx.command)) {
      const { runPackageCommand } = await import("./cli/package-cmds.js");
      handled = await runPackageCommand(ctx);
    } else if (WORKSPACE_COMMANDS.has(ctx.command)) {
      const { runWorkspaceCommand } = await import("./cli/workspace-cmds.js");
      handled = await runWorkspaceCommand(ctx);
    } else {
      const { runSecurityCloudCommand } = await import("./cli/security-cloud-cmds.js");
      handled = await runSecurityCloudCommand(ctx);
    }

    if (!handled) {
      const { logError } = await import("./ui/reporter.js");
      logError(`Unknown command '${ctx.command}'. Run 'poly --help' for usage.`);
      process.exit(1);
    }
  } catch (err) {
    await handleCliError(err, ctx);
  }
}

main();
