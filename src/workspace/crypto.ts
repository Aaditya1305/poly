export type { ParsedManifestDep } from "./extractors/common.js";
export { computeFileHash } from "./extractors/common.js";
export {
  extractBackendMobileDependencies,
  extractDirectDependencies,
  extractTier2ManifestDependencies,
} from "./extractors/core-backends.js";
export {
  extractLongTailDependencies,
  extractPhase7Dependencies,
} from "./extractors/languages-extended.js";
export {
  extractPhase6Dependencies,
  extractPhase8Dependencies,
  extractPhase9Dependencies,
  extractPhase10Dependencies,
} from "./extractors/platforms-infra.js";
