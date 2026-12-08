import { BACKEND_MOBILE_ADAPTERS } from "./backend-mobile.js";
import { CORE_ADAPTERS } from "./core.js";
import { CPP_JULIA_ADAPTERS } from "./cpp-julia.js";
import { LONGTAIL_ADAPTERS } from "./longtail.js";
import { PHASE6_ADAPTERS } from "./phase6.js";
import { PHASE7_ADAPTERS } from "./phase7.js";
import { PHASE8_ADAPTERS } from "./phase8.js";
import { PHASE9_ADAPTERS } from "./phase9.js";
import { PHASE10_ADAPTERS } from "./phase10.js";
import { engineRegistry } from "./registry.js";
import { TIER2_MANIFEST_ADAPTERS } from "./tier2-manifest.js";

// Side-effect registration when importing the full barrel (`engines/index.js`) so synchronous callers work seamlessly.
for (const adapter of [
  ...CORE_ADAPTERS,
  ...BACKEND_MOBILE_ADAPTERS,
  ...CPP_JULIA_ADAPTERS,
  ...TIER2_MANIFEST_ADAPTERS,
  ...LONGTAIL_ADAPTERS,
  ...PHASE6_ADAPTERS,
  ...PHASE7_ADAPTERS,
  ...PHASE8_ADAPTERS,
  ...PHASE9_ADAPTERS,
  ...PHASE10_ADAPTERS,
]) {
  engineRegistry.register(adapter);
}

export {
  BACKEND_MOBILE_ADAPTERS,
  composerAdapter,
  gemAdapter,
  nugetAdapter,
  pubAdapter,
} from "./backend-mobile.js";

export { BaseEngine } from "./base.js";
export {
  CORE_ADAPTERS,
  cargoAdapter,
  condaAdapter,
  goAdapter,
  jsrAdapter,
  npmAdapter,
  pypiAdapter,
} from "./core.js";
export {
  CPP_JULIA_ADAPTERS,
  conanAdapter,
  juliaAdapter,
  mesonAdapter,
  vcpkgAdapter,
} from "./cpp-julia.js";
export {
  createCustomEngineAdapter,
  expandCommandTemplate,
  parseCustomEnginesFromToml,
  registerCustomEnginesFromConfig,
  syncCustomEnginesInDir,
} from "./custom.js";
export {
  type DeclarativeCommandSpec,
  DeclarativeEngine,
  defineDeclarativeAdapter,
  type EngineAdapter,
} from "./declarative.js";
export { GoEngine } from "./go.js";
export {
  cpanAdapter,
  cranAdapter,
  hackageAdapter,
  LONGTAIL_ADAPTERS,
  luarocksAdapter,
} from "./longtail.js";
export {
  ensureGradleRepository,
  ensurePomRepository,
  inferJvmRepositoryKind,
  type JvmExternalRepoKind,
} from "./mutators/jvm.js";
export {
  type ExpoCompatibilityIssue,
  type ExpoCompatibilityReport,
  formatBioconductorInstallScript,
  inspectExpoCompatibility,
  mutateBioconductorDescription,
  mutateExpoAppConfig,
  mutateMcpManifest,
  mutateStackYaml,
  mutateVscodeExtensionsJson,
  normalizeExtensionId,
  normalizeMcpServerName,
} from "./mutators/phase6.js";
export {
  mutateClojureDepsEdn,
  mutateDubManifest,
  mutateElmJson,
  mutateFpmToml,
  mutateHaxelibJson,
  mutateLeinProjectClj,
  mutateNimbleFile,
  mutateOpamFile,
  mutateShardYml,
  mutateSpagoYaml,
  mutateZigZon,
  parseClojureCoordinates,
  parseZigZonDependencies,
  parseZigZonFingerprint,
  type ZigZonDependency,
  type ZigZonMetadata,
} from "./mutators/phase7.js";
export {
  fetchOciManifestDigest,
  mutateAnsibleRequirementsYaml,
  mutateChartYaml,
  mutateComposeYaml,
  mutateDockerfile,
  mutateGodotManifest,
  mutateTerraformHcl,
  mutateUnityManifestJson,
  type OciImageRef,
  parseOciImageRef,
  parseTerraformLockHcl,
  type TerraformProviderLock,
} from "./mutators/phase8.js";
export {
  type FlakeLockInputNode,
  mutateBazelModule,
  mutateFlakeNix,
  mutateGuixManifest,
  parseFlakeLock,
} from "./mutators/phase9.js";
export {
  mutateApkManifest,
  mutateAptfile,
  mutateBrewfile,
  mutateChocolateyConfig,
  mutateDnfPackages,
  mutatePacmanManifest,
  mutatePortfile,
  mutateScoopfileJson,
  mutateWingetManifest,
} from "./mutators/phase10.js";
export { type NodeCli, NodeEngine } from "./node.js";
export {
  bioconductorAdapter,
  expoAdapter,
  mcpAdapter,
  openvsxAdapter,
  PHASE6_ADAPTERS,
  stackageAdapter,
  vscodeAdapter,
} from "./phase6.js";
export {
  clojarsAdapter,
  dubAdapter,
  elmAdapter,
  fpmAdapter,
  haxelibAdapter,
  nimbleAdapter,
  opamAdapter,
  PHASE7_ADAPTERS,
  pursuitAdapter,
  shardsAdapter,
  zigAdapter,
} from "./phase7.js";
export {
  ansibleAdapter,
  dockerAdapter,
  godotAdapter,
  helmAdapter,
  openupmAdapter,
  PHASE8_ADAPTERS,
  terraformAdapter,
} from "./phase8.js";
export {
  bcrAdapter,
  guixAdapter,
  nixAdapter,
  PHASE9_ADAPTERS,
} from "./phase9.js";
export {
  apkAdapter,
  aptAdapter,
  chocolateyAdapter,
  dnfAdapter,
  homebrewAdapter,
  macportsAdapter,
  PHASE10_ADAPTERS,
  pacmanAdapter,
  scoopAdapter,
  wingetAdapter,
} from "./phase10.js";
export { type PythonCli, PythonEngine } from "./python.js";
export {
  EngineRegistry,
  engineRegistry,
  resolveEcosystemLockContext,
} from "./registry.js";
export { RustEngine } from "./rust.js";
export {
  carthageAdapter,
  cocoapodsAdapter,
  gradleAdapter,
  hexAdapter,
  mavenAdapter,
  rebar3Adapter,
  sbtAdapter,
  swiftAdapter,
  TIER2_MANIFEST_ADAPTERS,
} from "./tier2-manifest.js";
