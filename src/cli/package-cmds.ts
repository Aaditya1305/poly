import type { Ecosystem } from "../types.js";
import type { CliContext } from "./helpers.js";

export async function runPackageCommand(ctx: CliContext): Promise<boolean> {
  const { logError, logHeader, logSuccess } = await import("../ui/reporter.js");
  const {
    args,
    command,
    cwd,
    positionalArgs,
    isDev,
    isAll,
    isFrozen,
    isSilent,
    isAgent,
    isSandbox,
    isJson,
    allowUntested,
    allowScripts,
    filterPattern,
    formatRaw,
  } = ctx;

  switch (command) {
    case "add": {
      if (positionalArgs.length === 0) {
        if (isAgent || isJson) {
          console.log(
            JSON.stringify({
              status: "error",
              code: "MISSING_ARGUMENT",
              message:
                "Missing package argument. Example: 'poly add pypi:fastapi' or 'poly add zod'",
            }),
          );
        } else {
          logError("Missing package argument. Example: 'poly add pypi:fastapi' or 'poly add zod'");
        }
        process.exit(1);
      }

      const { PolyDispatcher } = await import("../dispatcher/index.js");
      const { writeCompositeLockfile } = await import("../workspace/index.js");
      const dispatcher = new PolyDispatcher();
      const results = [];
      for (const pkg of positionalArgs) {
        const res = await dispatcher.add(pkg, {
          isDev,
          silent: isSilent || isAgent,
          cwd,
          sandbox: isSandbox,
          allowScripts,
          allowUntested,
          agent: isAgent,
        });
        results.push({
          package: pkg,
          engine: res.engine,
          durationMs: res.durationMs,
          success: res.exitCode === 0,
        });
      }
      writeCompositeLockfile(cwd);

      if (isAgent || isJson) {
        console.log(
          JSON.stringify({
            status: "success",
            action: "add",
            packages: positionalArgs,
            sandboxed: isSandbox,
            lockfile_updated: true,
            results,
          }),
        );
      }
      return true;
    }

    case "try":
    case "x": {
      if (positionalArgs.length === 0) {
        logError("Missing package argument. Example: 'poly try pypi:yt-dlp -- --version'");
        process.exit(1);
      }
      const targetPkg = positionalArgs[0];
      const doubleDashIdx = args.indexOf("--");
      let passThroughArgs: string[] = [];
      if (doubleDashIdx !== -1) {
        passThroughArgs = args.slice(doubleDashIdx + 1);
      } else if (positionalArgs.length > 1) {
        passThroughArgs = positionalArgs.slice(1);
      }

      const { runEphemeralTry } = await import("../sandbox/index.js");
      const exitCode = await runEphemeralTry(targetPkg, passThroughArgs, {
        silent: isSilent,
      });
      process.exit(exitCode);
      return true;
    }

    case "remove":
    case "rm": {
      if (positionalArgs.length === 0) {
        if (isAgent || isJson) {
          console.log(
            JSON.stringify({
              status: "error",
              code: "MISSING_ARGUMENT",
              message: "Missing package argument. Example: 'poly remove lodash'",
            }),
          );
        } else {
          logError("Missing package argument. Example: 'poly remove lodash'");
        }
        process.exit(1);
      }

      const { PolyDispatcher } = await import("../dispatcher/index.js");
      const { writeCompositeLockfile } = await import("../workspace/index.js");
      const dispatcher = new PolyDispatcher();
      for (const pkg of positionalArgs) {
        await dispatcher.remove(pkg, {
          silent: isSilent || isAgent,
          cwd,
          agent: isAgent,
        });
      }
      writeCompositeLockfile(cwd);

      if (isAgent || isJson) {
        console.log(
          JSON.stringify({
            status: "success",
            action: "remove",
            packages: positionalArgs,
            lockfile_updated: true,
          }),
        );
      }
      return true;
    }

    case "install":
    case "sync":
    case "i": {
      const { WorkspaceDispatcher, loadWorkspaceConfig, writeCompositeLockfile } = await import(
        "../workspace/index.js"
      );
      const workspaceConfig = loadWorkspaceConfig(cwd);

      if (workspaceConfig || isFrozen || isAll) {
        if (!isAgent && !isJson) {
          logHeader(`Synchronizing workspace (${isFrozen ? "FROZEN MODE" : "PARALLEL"})`);
        }
        const wsDispatcher = new WorkspaceDispatcher();
        const results = await wsDispatcher.syncWorkspace(cwd, {
          frozen: isFrozen,
          silent: isSilent || isAgent,
        });
        const totalMs = results.reduce((acc, r) => acc + r.durationMs, 0);
        if (isAgent || isJson) {
          console.log(
            JSON.stringify({
              status: "success",
              action: "sync",
              members: results.length,
              sandboxed: isSandbox,
              frozen: isFrozen,
              duration_ms: totalMs,
              lockfile: "poly.lock",
            }),
          );
        } else {
          logSuccess(`Synchronized ${results.length} workspace members in parallel`, totalMs);
        }
      } else {
        const { PolyDispatcher } = await import("../dispatcher/index.js");
        const dispatcher = new PolyDispatcher();
        const res = await dispatcher.install({
          all: false,
          silent: isSilent || isAgent,
          cwd,
          sandbox: isSandbox,
          allowScripts,
          agent: isAgent,
        });
        writeCompositeLockfile(cwd);
        if (isAgent || isJson) {
          console.log(
            JSON.stringify({
              status: "success",
              action: "install",
              sandboxed: isSandbox,
              duration_ms: res[0]?.durationMs ?? 0,
              lockfile_updated: true,
            }),
          );
        }
      }
      return true;
    }

    case "outdated": {
      const isJsonOutput = isJson || formatRaw === "json";
      if (!isJsonOutput) {
        logHeader("Scanning dependencies across Node.js, Python, Rust, and Go...");
      }

      const { scanOutdatedDependencies, formatOutdatedReport } = await import(
        "../outdated/index.js"
      );
      const report = await scanOutdatedDependencies(cwd, { filter: filterPattern });

      if (isJsonOutput) {
        console.log(JSON.stringify(report, null, 2));
      } else if (report.outdatedCount === 0) {
        logSuccess(
          `All ${report.totalScanned} dependencies across ecosystems are up to date! (${report.durationMs}ms)`,
        );
      } else {
        console.log(formatOutdatedReport(report));
      }
      return true;
    }

    case "upgrade": {
      const isJsonOutput = isJson || formatRaw === "json";
      if (!isJsonOutput) {
        logHeader("Batch-upgrading outdated dependencies across workspace...");
      }

      const { executeBatchUpgrade } = await import("../outdated/index.js");
      const report = await executeBatchUpgrade(cwd, {
        packages: positionalArgs.length > 0 ? positionalArgs : undefined,
        filter: filterPattern,
      });

      if (isJsonOutput) {
        console.log(JSON.stringify(report, null, 2));
      } else if (report.totalUpgraded === 0) {
        logSuccess("No packages required upgrading. Workspace is already up to date.");
      } else {
        console.log("");
        for (const res of report.results) {
          if (res.success) {
            console.log(
              `  \x1b[32m✔\x1b[0m [\x1b[36m${res.ecosystem}\x1b[0m] \x1b[1m${res.name}\x1b[0m: ${res.fromVersion} \x1b[32m➔\x1b[0m ${res.toVersion} (${res.memberPath})`,
            );
          } else {
            console.log(
              `  \x1b[31m✖\x1b[0m [\x1b[36m${res.ecosystem}\x1b[0m] \x1b[1m${res.name}\x1b[0m: ${res.error}`,
            );
          }
        }
        logSuccess(
          `Successfully upgraded ${report.totalUpgraded} package(s) and synchronized composite poly.lock (${report.durationMs}ms)!`,
        );
      }
      return true;
    }

    case "update":
    case "up": {
      const { PolyDispatcher } = await import("../dispatcher/index.js");
      const { writeCompositeLockfile } = await import("../workspace/index.js");
      const dispatcher = new PolyDispatcher();
      const updateOptions = {
        all: isAll,
        silent: isSilent || isAgent,
        cwd,
        sandbox: isSandbox,
        allowScripts,
        allowUntested,
        agent: isAgent,
      };
      const results = [];
      if (positionalArgs.length > 0) {
        for (const pkg of positionalArgs) {
          const updated = await dispatcher.update(pkg, updateOptions);
          for (const res of updated) {
            results.push({
              package: pkg,
              engine: res.engine,
              durationMs: res.durationMs,
              success: res.exitCode === 0,
            });
          }
        }
      } else {
        const updated = await dispatcher.update(undefined, updateOptions);
        for (const res of updated) {
          results.push({
            engine: res.engine,
            durationMs: res.durationMs,
            success: res.exitCode === 0,
          });
        }
      }
      writeCompositeLockfile(cwd);

      if (isAgent || isJson) {
        console.log(
          JSON.stringify({
            status: "success",
            action: "update",
            packages: positionalArgs,
            all: isAll,
            sandboxed: isSandbox,
            lockfile_updated: true,
            results,
          }),
        );
      }
      return true;
    }

    case "which": {
      const { PolyDispatcher } = await import("../dispatcher/index.js");
      const { engineRegistry } = await import("../engines/registry.js");
      const ecosystem = positionalArgs[0]?.toLowerCase() as Ecosystem;
      const resolved = ecosystem ? engineRegistry.resolveEcosystem(ecosystem) : undefined;
      if (!resolved) {
        const supported = engineRegistry
          .listEcosystems()
          .map((e) => `'${e}'`)
          .join(", ");
        logError(`Please specify a valid ecosystem: ${supported}`);
        process.exit(1);
      }

      await engineRegistry.ensureLoaded(resolved);
      const dispatcher = new PolyDispatcher();
      const info = dispatcher.which(resolved, cwd);
      if (isJson) {
        console.log(JSON.stringify({ ecosystem, ...info }, null, 2));
      } else {
        console.log(`Ecosystem: \x1b[36m${ecosystem}\x1b[0m`);
        console.log(`Engine:    \x1b[33m${info.engine}\x1b[0m`);
        console.log(`CLI tool:  \x1b[32m${info.effectiveCli}\x1b[0m`);
      }
      return true;
    }

    default:
      return false;
  }
}
