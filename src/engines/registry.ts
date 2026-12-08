import fs from "node:fs";
import path from "node:path";
import type { Ecosystem, EngineContext } from "../types.js";
import type { BaseEngine } from "./base.js";
import type { EngineAdapter } from "./declarative.js";
import { LANGUAGE_DESCRIPTORS } from "./descriptors/languages.js";
import { PLATFORM_DESCRIPTORS } from "./descriptors/platforms.js";

export type EngineGroupLoader = () => Promise<EngineAdapter[]>;

/**
 * Lightweight descriptor registered at startup without loading heavy engine or mutator modules.
 */
function createDescriptorStub(
  meta: Omit<EngineAdapter, "createEngine">,
  groupKey: string,
  loader: EngineGroupLoader,
  registry: EngineRegistry,
): EngineAdapter {
  return {
    ...meta,
    createEngine: () => {
      throw new Error(
        `Adapter '${meta.ecosystem}' is lazy-loaded (${groupKey}). Call 'await engineRegistry.ensureLoaded("${meta.ecosystem}")' first or import via 'engines/index.js'.`,
      );
    },
    __lazyGroup: groupKey,
    __loader: loader,
    __registry: registry,
  } as EngineAdapter & {
    __lazyGroup?: string;
    __loader?: EngineGroupLoader;
    __registry?: EngineRegistry;
  };
}

interface LazyEntry {
  groupKey: string;
  loader: EngineGroupLoader;
}

/**
 * Central extensible EngineAdapter registry powering detection, PURL parsing,
 * native command dispatch, OSV compliance mapping, private registry injection,
 * and on-demand lazy loading of ecosystem engines.
 */
export class EngineRegistry {
  private adapters = new Map<string, EngineAdapter>();
  private aliasIndex = new Map<string, string>();
  private purlIndex = new Map<string, string>();
  private lazyLoaders = new Map<string, LazyEntry>();
  private loadedAdapters = new Set<string>();
  private loadedGroups = new Map<string, Promise<EngineAdapter[]>>();

  /**
   * Registers an eager or fully hydrated EngineAdapter and marks it loaded.
   */
  register(adapter: EngineAdapter): void {
    const key = adapter.ecosystem.toLowerCase();
    this.adapters.set(key, adapter);
    this.loadedAdapters.add(key);
    this.lazyLoaders.delete(key);
    this.indexMetadata(adapter);
  }

  /**
   * Registers a lightweight adapter descriptor with an async module loader.
   * Only metadata (manifests, lockfiles, aliases, OSV/SBOM mappings) is held at startup;
   * actual engine/mutator code is dynamically imported when first activated.
   */
  registerLazy(
    meta: Omit<EngineAdapter, "createEngine">,
    groupKey: string,
    loader: EngineGroupLoader,
  ): void {
    const key = meta.ecosystem.toLowerCase();
    if (this.loadedAdapters.has(key)) return;

    const stub = createDescriptorStub(meta, groupKey, loader, this);
    this.adapters.set(key, stub);
    this.lazyLoaders.set(key, { groupKey, loader });
    this.indexMetadata(stub);
  }

  private indexMetadata(adapter: EngineAdapter): void {
    const key = adapter.ecosystem.toLowerCase();
    this.aliasIndex.set(key, adapter.ecosystem);
    this.purlIndex.set(key, adapter.ecosystem);

    for (const alias of adapter.aliases ?? []) {
      this.aliasIndex.set(alias.toLowerCase(), adapter.ecosystem);
    }
    for (const purlType of adapter.purlTypes ?? []) {
      this.purlIndex.set(purlType.toLowerCase(), adapter.ecosystem);
    }
  }

  unregister(ecosystem: string): boolean {
    const key = ecosystem.toLowerCase();
    const existing = this.adapters.get(key);
    if (!existing) return false;

    this.adapters.delete(key);
    this.loadedAdapters.delete(key);
    this.lazyLoaders.delete(key);
    this.aliasIndex.delete(key);
    this.purlIndex.delete(key);

    for (const alias of existing.aliases ?? []) {
      if (this.aliasIndex.get(alias.toLowerCase()) === existing.ecosystem) {
        this.aliasIndex.delete(alias.toLowerCase());
      }
    }
    for (const purlType of existing.purlTypes ?? []) {
      if (this.purlIndex.get(purlType.toLowerCase()) === existing.ecosystem) {
        this.purlIndex.delete(purlType.toLowerCase());
      }
    }
    return true;
  }

  resolveEcosystem(token: string): Ecosystem | undefined {
    return this.aliasIndex.get(token.trim().toLowerCase());
  }

  resolvePurlType(purlType: string): Ecosystem | undefined {
    return this.purlIndex.get(purlType.trim().toLowerCase());
  }

  getAdapter(ecosystemOrAlias: string): EngineAdapter | undefined {
    const resolved = this.resolveEcosystem(ecosystemOrAlias);
    if (!resolved) return undefined;
    return this.adapters.get(resolved.toLowerCase());
  }

  getAdapters(): EngineAdapter[] {
    return Array.from(this.adapters.values());
  }

  listEcosystems(): Ecosystem[] {
    return this.getAdapters().map((a) => a.ecosystem);
  }

  isSupported(ecosystemOrAlias: string): boolean {
    return this.getAdapter(ecosystemOrAlias) !== undefined;
  }

  isAdapterLoaded(ecosystemOrAlias: string): boolean {
    const resolved = this.resolveEcosystem(ecosystemOrAlias);
    return resolved ? this.loadedAdapters.has(resolved.toLowerCase()) : false;
  }

  getLoadedEcosystems(): Ecosystem[] {
    return Array.from(this.loadedAdapters);
  }

  /**
   * Lazily imports and registers the implementation module for a single ecosystem on demand.
   */
  async ensureLoaded(ecosystemOrAlias: string): Promise<EngineAdapter> {
    const resolved = this.resolveEcosystem(ecosystemOrAlias);
    if (!resolved) {
      throw new Error(
        `Unsupported ecosystem '${ecosystemOrAlias}'. Registered ecosystems: ${this.listEcosystems().join(", ")}`,
      );
    }

    const key = resolved.toLowerCase();
    const lazy = this.lazyLoaders.get(key);
    if (lazy) {
      let groupPromise = this.loadedGroups.get(lazy.groupKey);
      if (!groupPromise) {
        groupPromise = lazy.loader();
        this.loadedGroups.set(lazy.groupKey, groupPromise);
      }
      const loaded = await groupPromise;
      for (const adapter of loaded) {
        this.register(adapter);
      }
    }

    const active = this.adapters.get(key);
    if (!active) {
      throw new Error(`Failed to activate engine adapter for '${ecosystemOrAlias}'.`);
    }
    return active;
  }

  /**
   * Preloads ONLY the adapters corresponding to manifests actually present in `dir` (and parent git root).
   */
  async loadForDirectory(dir: string): Promise<Ecosystem[]> {
    const activated: Ecosystem[] = [];
    const targetDir = path.resolve(dir);

    for (const adapter of this.getAdapters()) {
      let found = false;
      for (const pattern of adapter.manifests) {
        if (!pattern.includes("*") && !pattern.includes("?")) {
          if (fs.existsSync(path.join(targetDir, pattern))) {
            found = true;
            break;
          }
        } else {
          try {
            const entries = fs.readdirSync(targetDir);
            const escaped = pattern
              .replace(/[.+^${}()|[\]\\]/g, "\\$&")
              .replace(/\*/g, ".*")
              .replace(/\?/g, ".");
            if (entries.some((e) => new RegExp(`^${escaped}$`, "i").test(e))) {
              found = true;
              break;
            }
          } catch {
            // ignore unreadable dir
          }
        }
      }
      if (found) {
        await this.ensureLoaded(adapter.ecosystem);
        activated.push(adapter.ecosystem);
      }
    }

    return activated;
  }

  createEngine(ecosystemOrAlias: string, ctx?: EngineContext): BaseEngine {
    const adapter = this.getAdapter(ecosystemOrAlias);
    if (!adapter) {
      throw new Error(
        `Unsupported ecosystem '${ecosystemOrAlias}'. Registered ecosystems: ${this.listEcosystems().join(", ")}`,
      );
    }
    this.loadedAdapters.add(adapter.ecosystem.toLowerCase());
    return adapter.createEngine({ ...ctx, ecosystem: adapter.ecosystem });
  }

  getOsvEcosystem(ecosystem: string): string | undefined {
    return this.getAdapter(ecosystem)?.osvEcosystem;
  }

  getSbomPurlType(ecosystem: string): string {
    const adapter = this.getAdapter(ecosystem);
    return adapter?.sbomPurlType ?? adapter?.purlTypes?.[0] ?? ecosystem;
  }
}

export const engineRegistry = new EngineRegistry();

const PHASE_ORDER = new Map<string, number>([
  ["core", 0],
  ["backend-mobile", 1],
  ["cpp-julia", 2],
  ["tier2-manifest", 3],
  ["longtail", 4],
  ["phase6", 5],
  ["phase7", 6],
  ["phase8", 7],
  ["phase9", 8],
  ["phase10", 9],
]);

const orderedDescriptors = [...LANGUAGE_DESCRIPTORS, ...PLATFORM_DESCRIPTORS].sort(
  (a, b) => (PHASE_ORDER.get(a.groupKey) ?? 99) - (PHASE_ORDER.get(b.groupKey) ?? 99),
);

for (const item of orderedDescriptors) {
  engineRegistry.registerLazy(item.meta, item.groupKey, item.loader);
}

/** Ensures a PackageSpec target cleanly detects its first existing manifest file in cwd if missing. */
export function resolveEcosystemLockContext(ecosystem: Ecosystem, cwd: string): EngineContext {
  const adapter = engineRegistry.getAdapter(ecosystem);
  if (!adapter) return { cwd, ecosystem };

  let manifest: string | undefined;
  let lockfile: string | undefined;

  for (const m of adapter.manifests) {
    if (!m.includes("*") && !m.includes("?") && fs.existsSync(`${cwd}/${m}`)) {
      manifest = m;
      break;
    }
  }
  for (const l of adapter.lockfiles) {
    if (fs.existsSync(`${cwd}/${l}`)) {
      lockfile = l;
      break;
    }
  }

  return { cwd, ecosystem: adapter.ecosystem, manifest, lockfile };
}
