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
  CORE_ADAPTERS,
  cargoAdapter,
  condaAdapter,
  goAdapter,
  jsrAdapter,
  npmAdapter,
  pypiAdapter,
} from "./core.js";

export { BaseEngine } from "./base.js";
export {
  BACKEND_MOBILE_ADAPTERS,
  composerAdapter,
  gemAdapter,
  nugetAdapter,
  pubAdapter,
} from "./backend-mobile.js";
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
  DeclarativeEngine,
  defineDeclarativeAdapter,
  type DeclarativeCommandSpec,
  type EngineAdapter,
} from "./declarative.js";
export { GoEngine } from "./go.js";
export {
  LONGTAIL_ADAPTERS,
  cpanAdapter,
  cranAdapter,
  hackageAdapter,
  luarocksAdapter,
} from "./longtail.js";
export {
  PHASE6_ADAPTERS,
  bioconductorAdapter,
  expoAdapter,
  mcpAdapter,
  openvsxAdapter,
  stackageAdapter,
  vscodeAdapter,
} from "./phase6.js";
export {
  ensureGradleRepository,
  ensurePomRepository,
  inferJvmRepositoryKind,
  type JvmExternalRepoKind,
} from "./mutators/jvm.js";
export {
  formatBioconductorInstallScript,
  inspectExpoCompatibility,
  mutateBioconductorDescription,
  mutateExpoAppConfig,
  mutateMcpManifest,
  mutateStackYaml,
  mutateVscodeExtensionsJson,
  normalizeExtensionId,
  normalizeMcpServerName,
  type ExpoCompatibilityIssue,
  type ExpoCompatibilityReport,
} from "./mutators/phase6.js";
export {
  PHASE7_ADAPTERS,
  clojarsAdapter,
  dubAdapter,
  elmAdapter,
  fpmAdapter,
  haxelibAdapter,
  nimbleAdapter,
  opamAdapter,
  pursuitAdapter,
  shardsAdapter,
  zigAdapter,
} from "./phase7.js";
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
  PHASE8_ADAPTERS,
  ansibleAdapter,
  dockerAdapter,
  godotAdapter,
  helmAdapter,
  openupmAdapter,
  terraformAdapter,
} from "./phase8.js";
export {
  fetchOciManifestDigest,
  mutateAnsibleRequirementsYaml,
  mutateChartYaml,
  mutateComposeYaml,
  mutateDockerfile,
  mutateGodotManifest,
  mutateTerraformHcl,
  mutateUnityManifestJson,
  parseOciImageRef,
  parseTerraformLockHcl,
  type OciImageRef,
  type TerraformProviderLock,
} from "./mutators/phase8.js";
export {
  PHASE9_ADAPTERS,
  bcrAdapter,
  guixAdapter,
  nixAdapter,
} from "./phase9.js";
export {
  mutateBazelModule,
  mutateFlakeNix,
  mutateGuixManifest,
  parseFlakeLock,
  type FlakeLockInputNode,
} from "./mutators/phase9.js";
export {
  PHASE10_ADAPTERS,
  apkAdapter,
  aptAdapter,
  chocolateyAdapter,
  dnfAdapter,
  homebrewAdapter,
  macportsAdapter,
  pacmanAdapter,
  scoopAdapter,
  wingetAdapter,
} from "./phase10.js";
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
export { NodeEngine, type NodeCli } from "./node.js";
export { PythonEngine, type PythonCli } from "./python.js";
export {
  EngineRegistry,
  engineRegistry,
  resolveEcosystemLockContext,
} from "./registry.js";
export { RustEngine } from "./rust.js";
export {
  TIER2_MANIFEST_ADAPTERS,
  carthageAdapter,
  cocoapodsAdapter,
  gradleAdapter,
  hexAdapter,
  mavenAdapter,
  rebar3Adapter,
  sbtAdapter,
  swiftAdapter,
} from "./tier2-manifest.js";
