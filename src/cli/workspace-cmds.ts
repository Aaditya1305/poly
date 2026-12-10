import fs from "node:fs";
import path from "node:path";
import type { SupportedShell } from "../completion/index.js";
import { type CliContext, runMcpSetupCli } from "./helpers.js";

export async function runWorkspaceCommand(ctx: CliContext): Promise<boolean> {
  const { logError, logHeader, logSuccess } = await import("../ui/reporter.js");
  const {
    args,
    command,
    cwd,
    positionalArgs,
    isAll,
    isVerify,
    isSilent,
    isAgent,
    isJson,
    isAffected,
    filterPattern,
    baseRef,
    formatRaw,
    urlVal,
    tokenVal,
    workspaceVal,
    branchVal,
    getFlagVal,
  } = ctx;

  switch (command) {
    case "dev": {
      const { WorkspaceRunner } = await import("../workspace/index.js");
      const runner = new WorkspaceRunner();
      try {
        await runner.runDevMatrix(cwd, {
          filter: filterPattern,
          affected: isAffected,
          base: baseRef,
        });
      } catch (err: unknown) {
        logError(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
      return true;
    }

    case "run": {
      const taskName = positionalArgs[0];
      if (!taskName) {
        logError("Missing task name. Example: 'poly run dev' or 'poly run test'");
        process.exit(1);
      }

      const { WorkspaceRunner } = await import("../workspace/index.js");
      const runner = new WorkspaceRunner();
      if (taskName === "dev") {
        try {
          await runner.runDevMatrix(cwd, {
            filter: filterPattern,
            affected: isAffected,
            base: baseRef,
          });
        } catch (err: unknown) {
          logError(err instanceof Error ? err.message : String(err));
          process.exit(1);
        }
        return true;
      }

      const useCache = !args.includes("--no-cache");
      const isJsonOutput = isJson || formatRaw === "json" || isAgent;
      if (!isJsonOutput && !isSilent) {
        logHeader(`Running task '${taskName}' across workspace members...`);
      }
      const results = await runner.runTask(cwd, taskName, {
        filter: filterPattern,
        silent: isSilent || isJsonOutput,
        affected: isAffected,
        base: baseRef,
        cache: useCache,
      });

      if (results.length === 0 && isAffected) {
        if (isJsonOutput) {
          console.log(
            JSON.stringify(
              {
                status: "success",
                task: taskName,
                affected: true,
                executed: 0,
                cachedHits: 0,
                message: "No affected workspace members detected. 0 tasks executed.",
              },
              null,
              2,
            ),
          );
        } else {
          logSuccess(`No affected workspace members detected. 0 tasks executed for '${taskName}'.`);
        }
        return true;
      }

      const failed = results.filter((r) => r.exitCode !== 0);
      const cachedHits = results.filter((r) => r.cached).length;
      if (isJsonOutput) {
        console.log(
          JSON.stringify(
            {
              status: failed.length === 0 ? "success" : "error",
              task: taskName,
              affected: isAffected,
              cacheEnabled: useCache,
              totalTargets: results.length,
              cachedHits,
              executed: results.length - cachedHits,
              results,
            },
            null,
            2,
          ),
        );
        if (failed.length > 0) process.exit(1);
        return true;
      }

      if (failed.length > 0) {
        logError(
          `Task '${taskName}' failed in ${failed.length} member(s): ${failed.map((f) => f.member).join(", ")}`,
        );
        process.exit(1);
      } else {
        const cacheSummary =
          cachedHits > 0
            ? ` (${cachedHits} cached replay, ${results.length - cachedHits} executed)`
            : "";
        logSuccess(`Task '${taskName}' completed successfully across all targets${cacheSummary}.`);
      }
      return true;
    }

    case "test": {
      const useCache = !args.includes("--no-cache");
      const isJsonOutput = isJson || formatRaw === "json";
      if (!isJsonOutput && !isSilent) {
        logHeader("Running test suites across workspace members...");
      }
      const { WorkspaceRunner } = await import("../workspace/index.js");
      const runner = new WorkspaceRunner();
      const results = await runner.runTask(cwd, "test", {
        filter: filterPattern,
        silent: isSilent || isJsonOutput,
        affected: isAffected,
        base: baseRef,
        cache: useCache,
      });

      if (results.length === 0 && isAffected) {
        if (isJsonOutput) {
          console.log(
            JSON.stringify(
              {
                task: "test",
                affected: true,
                total: 0,
                passed: 0,
                failed: 0,
                results: [],
                skipped: true,
              },
              null,
              2,
            ),
          );
        } else {
          logSuccess("No affected workspace members detected. 0 tests executed.");
        }
        return true;
      }

      const failed = results.filter((r) => r.exitCode !== 0);
      if (isJsonOutput) {
        console.log(
          JSON.stringify(
            {
              task: "test",
              affected: isAffected,
              total: results.length,
              passed: results.filter((r) => r.exitCode === 0).length,
              failed: failed.length,
              results: results.map((r) => ({
                member: r.member,
                command: r.command,
                exitCode: r.exitCode,
                success: r.exitCode === 0,
              })),
            },
            null,
            2,
          ),
        );
      } else if (failed.length > 0) {
        logError(
          `Tests failed in ${failed.length} member(s): ${failed.map((f) => f.member).join(", ")}`,
        );
      } else {
        logSuccess("All test suites passed successfully across all workspace targets.");
      }

      if (failed.length > 0) {
        process.exit(1);
      }
      return true;
    }

    case "detect": {
      const { detectContexts, resolvePrimaryContext } = await import("../detector/index.js");
      const isJsonOutput = isJson || formatRaw === "json";
      const contexts = detectContexts(cwd);
      const primary = resolvePrimaryContext(cwd);

      if (isJsonOutput) {
        console.log(
          JSON.stringify(
            {
              root: cwd,
              primary: primary.primary
                ? {
                    ecosystem: primary.primary.ecosystem,
                    manifest: primary.primary.manifestFile,
                    lockfile: primary.primary.lockfile,
                    directory: path.relative(cwd, primary.primary.directory) || ".",
                  }
                : null,
              conflicts: primary.conflicts.map((c) => ({
                ecosystem: c.ecosystem,
                manifest: c.manifestFile,
                lockfile: c.lockfile,
                directory: path.relative(cwd, c.directory) || ".",
              })),
              environments: contexts.map((c) => ({
                ecosystem: c.ecosystem,
                manifest: c.manifestFile,
                lockfile: c.lockfile,
                directory: path.relative(cwd, c.directory) || ".",
                distance: c.distance,
              })),
            },
            null,
            2,
          ),
        );
      } else {
        logHeader("Detecting project environments and manifests...");
        if (contexts.length === 0) {
          console.log("No recognized manifests found in current directory or parent tree.");
        } else {
          console.log(`\nFound ${contexts.length} project environment(s):`);
          for (const c of contexts) {
            const relDir = path.relative(cwd, c.directory) || ".";
            console.log(
              `  • \x1b[1m${c.ecosystem}\x1b[0m at \x1b[36m${relDir}\x1b[0m (manifest: ${c.manifestFile}${c.lockfile ? `, lockfile: ${c.lockfile}` : ""})`,
            );
          }
          if (primary.primary) {
            logSuccess(
              `Primary active ecosystem: ${primary.primary.ecosystem} (${primary.primary.manifestFile})`,
            );
          }
        }
      }
      return true;
    }

    case "list":
    case "ls": {
      const { resolveWorkspaceMembers, extractDirectDependencies } = await import(
        "../workspace/index.js"
      );
      const isJsonOutput = isJson || formatRaw === "json";
      const members = resolveWorkspaceMembers(cwd);
      const memberList = [];
      let totalDepsCount = 0;

      for (const m of members) {
        const manifestPath = path.join(m.absoluteDir, m.context.manifestFile);
        const deps = extractDirectDependencies(manifestPath, m.context.ecosystem);
        totalDepsCount += deps.length;
        memberList.push({
          path: m.relativeDir,
          ecosystem: m.context.ecosystem,
          manifest: m.context.manifestFile,
          lockfile: m.context.lockfile,
          dependencyCount: deps.length,
          dependencies: deps,
        });
      }

      if (isJsonOutput) {
        console.log(
          JSON.stringify(
            {
              workspace: path.basename(cwd),
              totalMembers: members.length,
              totalDependencies: totalDepsCount,
              members: memberList,
            },
            null,
            2,
          ),
        );
      } else {
        logHeader(`Listing workspace members & dependencies (${members.length} members)...`);
        for (const m of memberList) {
          console.log(
            `\n  \x1b[1m${m.path}\x1b[0m (\x1b[36m${m.ecosystem}\x1b[0m — ${m.manifest}):`,
          );
          if (m.dependencies.length === 0) {
            console.log("    (no direct dependencies declared)");
          } else {
            for (const dep of m.dependencies) {
              console.log(`    • ${dep}`);
            }
          }
        }
        console.log(
          `\nTotal: ${totalDepsCount} direct dependencies across ${members.length} workspace members.`,
        );
      }
      return true;
    }

    case "lock": {
      const { verifyCompositeLockfile, writeCompositeLockfile } = await import(
        "../workspace/index.js"
      );
      if (isVerify) {
        const drift = verifyCompositeLockfile(cwd);
        if (isJson) {
          console.log(JSON.stringify(drift, null, 2));
          if (drift.isDrifted) process.exit(1);
        } else {
          logHeader("Verifying composite poly.lock cryptographic integrity...");
          if (drift.isDrifted) {
            logError("Supply-chain drift detected! poly.lock is out of sync with disk:");
            for (const issue of drift.issues) {
              console.error(
                `  \x1b[31m✖\x1b[0m [${issue.memberPath}] ${issue.file}: ${issue.reason}`,
              );
            }
            process.exit(1);
          } else {
            logSuccess("poly.lock is 100% verified. All manifests and native lockfiles match.");
          }
        }
      } else {
        writeCompositeLockfile(cwd);
        logSuccess("Generated / updated composite poly.lock");
      }
      return true;
    }

    case "login": {
      const { handleLogin } = await import("../cloud/index.js");
      const ok = await handleLogin({ url: urlVal, token: tokenVal, workspace: workspaceVal });
      if (!ok) process.exit(1);
      return true;
    }

    case "logout": {
      const { handleLogout } = await import("../cloud/index.js");
      handleLogout();
      return true;
    }

    case "whoami": {
      const { handleWhoami } = await import("../cloud/index.js");
      handleWhoami({ json: isJson });
      return true;
    }

    case "cache": {
      const { PolyCacheManager } = await import("../cache/index.js");
      const { handleCachePurge, handleCacheStatus, handleLogin, handleLogout, handleWhoami } =
        await import("../cloud/index.js");
      const subCommand = positionalArgs[0]?.toLowerCase();
      const customKey = positionalArgs[1];
      const cacheManager = new PolyCacheManager();

      if (subCommand === "login") {
        const ok = await handleLogin({ url: urlVal, token: tokenVal, workspace: workspaceVal });
        if (!ok) process.exit(1);
      } else if (subCommand === "logout") {
        handleLogout();
      } else if (subCommand === "whoami") {
        handleWhoami({ json: isJson });
      } else if (subCommand === "status") {
        const status = await handleCacheStatus({
          url: urlVal,
          token: tokenVal,
          workspace: workspaceVal,
          json: isJson,
        });
        if (!status?.healthy) process.exit(1);
      } else if (subCommand === "purge") {
        await handleCachePurge({
          branch: branchVal || customKey,
          all: isAll,
          url: urlVal,
          token: tokenVal,
          workspace: workspaceVal,
          cwd,
        });
      } else if (subCommand === "save") {
        logHeader("Saving dependency artifacts to distributed cache...");
        const res = await cacheManager.save(cwd, { key: customKey });
        const sizeMb = ((res.sizeBytes ?? 0) / (1024 * 1024)).toFixed(2);
        logSuccess(
          `Saved cache entry '${res.key}' (${sizeMb} MB) via ${res.storageBackend} backend`,
          res.durationMs,
        );
      } else if (subCommand === "restore") {
        logHeader("Restoring dependency artifacts from cache...");
        const res = await cacheManager.restore(cwd, { key: customKey });
        if (res.hit) {
          const sizeMb = ((res.sizeBytes ?? 0) / (1024 * 1024)).toFixed(2);
          logSuccess(`Restored cache entry '${res.key}' (${sizeMb} MB) in ${res.durationMs}ms`);
        } else {
          console.log(`Cache miss for key '${res.key}'. Fresh installation required.`);
        }
      } else if (subCommand === "clean") {
        logHeader("Purging local poly dependency cache...");
        const res = await cacheManager.clean();
        const freedMb = (res.freedBytes / (1024 * 1024)).toFixed(2);
        logSuccess(`Purged ${res.removedKeys} cache entries (freed ${freedMb} MB)`);
      } else {
        logError(
          "Invalid cache subcommand. Use: 'poly cache status', 'poly cache purge', 'poly cache save', 'poly cache restore', or 'poly login'",
        );
        process.exit(1);
      }
      return true;
    }

    case "registry": {
      const subCommand = positionalArgs[0]?.toLowerCase();
      if (subCommand === "test" || subCommand === "check") {
        logHeader("Verifying corporate enterprise registries...");
        const { RegistryVerifier } = await import("../registry/index.js");
        const verifier = new RegistryVerifier();
        const results = await verifier.verifyAll(cwd);

        if (results.length === 0) {
          console.log(
            "No custom enterprise registries configured in poly.toml or environment variables.",
          );
        } else {
          for (const r of results) {
            const statusMark = r.isReachable ? "\x1b[32m✔\x1b[0m" : "\x1b[31m✖\x1b[0m";
            console.log(
              `  ${statusMark} [${r.ecosystem.toUpperCase()}] ${r.url} (${r.latencyMs}ms)`,
            );
            if (!r.isReachable && r.error) {
              console.log(`    ↳ \x1b[31mError: ${r.error}\x1b[0m`);
            }
          }
        }
      } else {
        logError("Invalid registry subcommand. Use: 'poly registry test'");
        process.exit(1);
      }
      return true;
    }

    case "doctor": {
      const isFix = args.includes("--fix");
      const isYes = args.includes("--yes") || args.includes("-y");
      const isDryRun = args.includes("--dry-run");
      if (!isJson) {
        logHeader("Diagnosing system health, toolchains, and workspace integrity...");
      }
      const { PolyDoctor } = await import("../doctor/index.js");
      const doctor = new PolyDoctor();

      if (isFix) {
        const fixReport = await doctor.fix(cwd, {
          yes: isYes,
          dryRun: isDryRun,
          interactive: Boolean(process.stdin.isTTY) && !isJson && !isAgent,
        });

        if (isJson) {
          console.log(JSON.stringify(fixReport, null, 2));
        } else {
          if (fixReport.results.length === 0) {
            logSuccess("No missing toolchains or workspace issues require fixing.");
          } else {
            for (const r of fixReport.results) {
              const mark =
                r.action === "fixed"
                  ? "\x1b[32m✔\x1b[0m"
                  : r.action === "failed"
                    ? "\x1b[31m✖\x1b[0m"
                    : "\x1b[33m▲\x1b[0m";
              console.log(`  ${mark} \x1b[1m${r.name}\x1b[0m [${r.action}]: ${r.message}`);
            }
            console.log(
              `\nDoctor Fix Summary: \x1b[32m${fixReport.fixedCount} fixed\x1b[0m, \x1b[33m${fixReport.manualCount} manual install hint(s)\x1b[0m`,
            );
          }
        }
        return true;
      }

      const report = await doctor.diagnose(cwd);

      if (isJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        const categories = [
          "Toolchain",
          "BuildEnvironment",
          "NetworkRegistry",
          "WorkspaceIntegrity",
        ] as const;

        for (const cat of categories) {
          const catChecks = report.checks.filter((c) => c.category === cat);
          if (catChecks.length === 0) continue;

          console.log(`\n\x1b[1m[${cat}]\x1b[0m`);
          for (const c of catChecks) {
            const icon =
              c.status === "OK"
                ? "\x1b[32m✔\x1b[0m"
                : c.status === "WARN"
                  ? "\x1b[33m▲\x1b[0m"
                  : "\x1b[31m✖\x1b[0m";
            console.log(`  ${icon} \x1b[1m${c.name}\x1b[0m: ${c.message}`);
            if (c.remediation) {
              console.log(`    ↳ \x1b[36mRemediation:\x1b[0m ${c.remediation}`);
            }
          }
        }

        console.log("\n──────────────────────────────────────────────────");
        console.log(
          `Diagnostic Summary (${report.durationMs}ms): ` +
            `\x1b[32m${report.passedCount} passed\x1b[0m, ` +
            `\x1b[33m${report.warnCount} warnings\x1b[0m, ` +
            `\x1b[31m${report.failCount} failed\x1b[0m`,
        );

        if (report.overallStatus === "OK") {
          logSuccess("All systems optimal. Your environment is fully configured for poly.");
        } else if (report.overallStatus === "WARN") {
          console.log(
            "\x1b[33m▲ System functional with recommendations. See remediations above.\x1b[0m",
          );
        } else {
          logError("Critical environment issues detected. Please follow the remediations above.");
          process.exit(1);
        }
      }
      return true;
    }

    case "setup-mcp": {
      const isJsonOutput = isJson || formatRaw === "json" || isAgent;
      const clientFilter = getFlagVal("--client") ?? getFlagVal("--clients") ?? positionalArgs[0];
      await runMcpSetupCli({
        cwd,
        clientFilter,
        dryRun: args.includes("--dry-run"),
        isJsonOutput,
        headerMessage: "Wiring Poly MCP server across AI coding agents...",
        successMessage: "Poly MCP server wired for detected AI editors and CLI agents!",
      });
      return true;
    }

    case "init": {
      const isIde = args.includes("--ide");
      const isMcp = args.includes("--mcp");
      const isJsonOutput = isJson || formatRaw === "json" || isAgent;
      if (isMcp) {
        const clientFilter = getFlagVal("--client") ?? getFlagVal("--clients") ?? positionalArgs[0];
        await runMcpSetupCli({
          cwd,
          clientFilter,
          dryRun: args.includes("--dry-run"),
          isJsonOutput,
          headerMessage: "Configuring Poly MCP server across AI coding agents...",
          successMessage: "Poly MCP integration configured!",
        });
      } else if (isIde) {
        const { setupIdeIntegration } = await import("../mcp/index.js");
        const target = (positionalArgs[0]?.toLowerCase() || "all") as "cursor" | "claude" | "all";
        const res = setupIdeIntegration(cwd, target);
        if (isJsonOutput) {
          console.log(
            JSON.stringify(
              {
                success: true,
                target,
                files: res.createdFiles.map((f) => path.relative(cwd, f)),
              },
              null,
              2,
            ),
          );
        } else {
          logHeader(`Configuring IDE extension & AI agent integration (${target})...`);
          for (const f of res.createdFiles) {
            console.log(`  \x1b[32m✔\x1b[0m Created \x1b[1m${path.relative(cwd, f)}\x1b[0m`);
          }
          logSuccess(
            "AI coding assistant directives generated (.cursorrules, .cursor/rules/poly.mdc, CLAUDE.md)!",
          );
        }
      } else {
        logHeader("Initializing poly workspace...");
        const tomlPath = path.join(cwd, "poly.toml");
        if (!fs.existsSync(tomlPath)) {
          fs.writeFileSync(
            tomlPath,
            `[workspace]\nmembers = ["apps/*", "services/*", "crates/*"]\n`,
            "utf-8",
          );
          logSuccess("Created poly.toml");
        } else {
          console.log("poly.toml already exists.");
        }
      }
      return true;
    }

    case "completion": {
      const { generateCompletionScript } = await import("../completion/index.js");
      const shell = (positionalArgs[0]?.toLowerCase() || "bash") as SupportedShell;
      try {
        process.stdout.write(generateCompletionScript(shell));
      } catch (err) {
        logError((err as Error).message);
        process.exit(1);
      }
      return true;
    }

    case "__complete": {
      const { resolveDynamicCompletions } = await import("../completion/index.js");
      const completeType = positionalArgs[0] || "commands";
      for (const c of resolveDynamicCompletions(completeType, cwd)) {
        console.log(c);
      }
      return true;
    }

    default:
      return false;
  }
}
