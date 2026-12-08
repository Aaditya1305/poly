import type { PackageSpec } from "../../types.js";
import { cleanVersionSpec, escapeRegex } from "./file-helpers.js";

export interface MavenCoordinates {
  groupId: string;
  artifactId: string;
  version?: string;
}

export type JvmExternalRepoKind = "google" | "jitpack";

/**
 * Infers whether a JVM artifact requires Google Android Maven or JitPack repository declarations.
 */
export function inferJvmRepositoryKind(coordinates: MavenCoordinates): JvmExternalRepoKind | null {
  const g = coordinates.groupId.toLowerCase();
  if (
    g.startsWith("androidx.") ||
    g.startsWith("com.android.") ||
    g.startsWith("com.google.android.") ||
    g === "com.google.firebase"
  ) {
    return "google";
  }
  if (g.startsWith("com.github.")) {
    return "jitpack";
  }
  return null;
}

function hasDeclaredRepositoryHost(content: string, host: string, pathPrefix = ""): boolean {
  const urls = content.match(/https?:\/\/[^\s"'<>)]+/gi) ?? [];
  for (const rawUrl of urls) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.hostname === host && (!pathPrefix || parsed.pathname.startsWith(pathPrefix))) {
        return true;
      }
    } catch {
      // Ignore malformed candidate URLs
    }
  }
  return false;
}

/**
 * Ensures `<repositories>` in `pom.xml` declares Google Android Maven (`dl.google.com/dl/android/maven2`)
 * or JitPack (`https://jitpack.io`).
 */
export function ensurePomRepository(content: string, repoKind: JvmExternalRepoKind): string {
  const url =
    repoKind === "google" ? "https://dl.google.com/dl/android/maven2" : "https://jitpack.io";
  const alreadyPresent =
    repoKind === "google"
      ? hasDeclaredRepositoryHost(content, "dl.google.com", "/dl/android/maven2")
      : hasDeclaredRepositoryHost(content, "jitpack.io");
  if (alreadyPresent) return content;

  const repoId = repoKind === "google" ? "google" : "jitpack.io";
  const eol = content.includes("\r\n") ? "\r\n" : "\n";

  const reposCloseMatch = content.match(/^([ \t]*)<\/repositories>/m);
  if (reposCloseMatch) {
    const baseIndent = reposCloseMatch[1];
    const repoIndent = `${baseIndent}    `;
    const propIndent = `${repoIndent}    `;
    const block =
      `${repoIndent}<repository>${eol}` +
      `${propIndent}<id>${repoId}</id>${eol}` +
      `${propIndent}<url>${url}</url>${eol}` +
      `${repoIndent}</repository>${eol}`;
    return content.replace(reposCloseMatch[0], `${block}${reposCloseMatch[0]}`);
  }

  const anchor = content.match(/^([ \t]*)<(?:dependencies|\/project)>/m);
  if (anchor) {
    const baseIndent = anchor[0].includes("</project>") ? `${anchor[1]}    ` : anchor[1];
    const repoIndent = `${baseIndent}    `;
    const propIndent = `${repoIndent}    `;
    const block =
      `${baseIndent}<repositories>${eol}` +
      `${repoIndent}<repository>${eol}` +
      `${propIndent}<id>${repoId}</id>${eol}` +
      `${propIndent}<url>${url}</url>${eol}` +
      `${repoIndent}</repository>${eol}` +
      `${baseIndent}</repositories>${eol}`;
    return content.replace(anchor[0], `${block}${anchor[0]}`);
  }

  return content;
}

/**
 * Ensures `repositories { ... }` in `build.gradle` / `build.gradle.kts` declares `google()` or `jitpack.io`.
 */
export function ensureGradleRepository(
  content: string,
  repoKind: JvmExternalRepoKind,
  isKotlinDsl = false,
): string {
  if (
    repoKind === "google" &&
    (/\bgoogle\s*\(\s*\)/.test(content) ||
      hasDeclaredRepositoryHost(content, "dl.google.com", "/dl/android/maven2"))
  ) {
    return content;
  }
  if (repoKind === "jitpack" && hasDeclaredRepositoryHost(content, "jitpack.io")) {
    return content;
  }

  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const repoLine =
    repoKind === "google"
      ? "google()"
      : isKotlinDsl
        ? 'maven("https://jitpack.io")'
        : "maven { url 'https://jitpack.io' }";

  const reposBlockRegex = /^([ \t]*)repositories\s*\{[\s\S]*?^\1\}/m;
  const blockMatch = content.match(reposBlockRegex);
  if (blockMatch) {
    const blockIndent = blockMatch[1];
    const itemIndent = `${blockIndent}    `;
    const closeToken = `${blockIndent}}`;
    const lastIdx = blockMatch[0].lastIndexOf(closeToken);
    if (lastIdx !== -1) {
      const updatedBlock =
        `${blockMatch[0].slice(0, lastIdx)}` +
        `${itemIndent}${repoLine}${eol}` +
        `${blockMatch[0].slice(lastIdx)}`;
      return content.replace(blockMatch[0], updatedBlock);
    }
  }

  const block = `repositories {${eol}    mavenCentral()${eol}    ${repoLine}${eol}}${eol}`;
  const depsMatch = content.match(/^[ \t]*dependencies\s*\{/m);
  if (depsMatch) {
    return content.replace(depsMatch[0], `${block}${eol}${depsMatch[0]}`);
  }
  return `${block}${eol}${content}`;
}

/**
 * Normalizes Maven/Gradle/sbt coordinates from `group:artifact`, `group/artifact`, or `namespace/name`.
 */
export function parseJvmCoordinates(pkg: PackageSpec): MavenCoordinates {
  const version = cleanVersionSpec(pkg.version);
  if (pkg.namespace) {
    return {
      groupId: pkg.namespace.replace(/^@/, ""),
      artifactId: pkg.name,
      version,
    };
  }
  if (pkg.name.includes(":")) {
    const [groupId, artifactId] = pkg.name.split(":", 2);
    return { groupId: groupId.trim(), artifactId: artifactId.trim(), version };
  }
  if (pkg.name.includes("/")) {
    const [groupId, artifactId] = pkg.name.split("/", 2);
    return { groupId: groupId.trim(), artifactId: artifactId.trim(), version };
  }
  return { groupId: "org.example", artifactId: pkg.name.trim(), version };
}

/**
 * Safely mutates a Maven pom.xml manifest (add/upsert or remove `<dependency>` block).
 */
export function mutatePomXml(content: string, action: "add" | "remove", pkg: PackageSpec): string {
  const coords = parseJvmCoordinates(pkg);
  const { groupId, artifactId, version } = coords;
  const gEsc = escapeRegex(groupId);
  const aEsc = escapeRegex(artifactId);

  const depBlockRegex = new RegExp(
    `[ \\t]*<dependency>\\s*<groupId>${gEsc}</groupId>\\s*<artifactId>${aEsc}</artifactId>[\\s\\S]*?</dependency>\\r?\\n?`,
    "m",
  );

  if (action === "remove") {
    return content.replace(depBlockRegex, "");
  }

  const inferredRepo = inferJvmRepositoryKind(coords);
  const baseContent = inferredRepo ? ensurePomRepository(content, inferredRepo) : content;

  const verLine = version ?? "RELEASE";
  const existing = baseContent.match(depBlockRegex);
  if (existing) {
    const versionTagRegex = /(<version>)([^<]*)(<\/version>)/;
    if (versionTagRegex.test(existing[0])) {
      const updatedBlock = existing[0].replace(versionTagRegex, `$1${verLine}$3`);
      return baseContent.replace(existing[0], updatedBlock);
    }
    return baseContent;
  }

  const eol = baseContent.includes("\r\n") ? "\r\n" : "\n";
  const scopeTag = pkg.isDev ? `${eol}            <scope>test</scope>` : "";

  const depsCloseMatch = baseContent.match(/^([ \t]*)<\/dependencies>/m);
  if (depsCloseMatch) {
    const baseIndent = depsCloseMatch[1];
    const depIndent = `${baseIndent}    `;
    const propIndent = `${depIndent}    `;
    const scopeLine = pkg.isDev ? `${eol}${propIndent}<scope>test</scope>` : "";
    const block =
      `${depIndent}<dependency>${eol}` +
      `${propIndent}<groupId>${groupId}</groupId>${eol}` +
      `${propIndent}<artifactId>${artifactId}</artifactId>${eol}` +
      `${propIndent}<version>${verLine}</version>${scopeLine}${eol}` +
      `${depIndent}</dependency>${eol}`;

    return baseContent.replace(depsCloseMatch[0], `${block}${depsCloseMatch[0]}`);
  }

  const projectCloseMatch = baseContent.match(/^([ \t]*)<\/project>/m);
  if (projectCloseMatch) {
    const baseIndent = `${projectCloseMatch[1]}    `;
    const depIndent = `${baseIndent}    `;
    const propIndent = `${depIndent}    `;
    const block =
      `${baseIndent}<dependencies>${eol}` +
      `${depIndent}<dependency>${eol}` +
      `${propIndent}<groupId>${groupId}</groupId>${eol}` +
      `${propIndent}<artifactId>${artifactId}</artifactId>${eol}` +
      `${propIndent}<version>${verLine}</version>${scopeTag}${eol}` +
      `${depIndent}</dependency>${eol}` +
      `${baseIndent}</dependencies>${eol}`;
    return baseContent.replace(projectCloseMatch[0], `${block}${projectCloseMatch[0]}`);
  }

  return baseContent;
}

/**
 * Safely mutates an Apache Ivy `ivy.xml` manifest.
 */
export function mutateIvyXml(content: string, action: "add" | "remove", pkg: PackageSpec): string {
  const { groupId, artifactId, version } = parseJvmCoordinates(pkg);
  const gEsc = escapeRegex(groupId);
  const aEsc = escapeRegex(artifactId);

  const tagRegex = new RegExp(
    `[ \\t]*<dependency\\b[^>]*org=["']${gEsc}["'][^>]*name=["']${aEsc}["'][^>]*/?>\\r?\\n?`,
    "m",
  );

  if (action === "remove") {
    return content.replace(tagRegex, "");
  }

  const ver = version ?? "latest.release";
  const existing = content.match(tagRegex);
  if (existing) {
    const updatedTag = existing[0].replace(/(\brev=["'])([^"']*)(["'])/, `$1${ver}$3`);
    return content.replace(existing[0], updatedTag);
  }

  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const closeMatch = content.match(/^([ \t]*)<\/dependencies>/m);
  if (closeMatch) {
    const indent = `${closeMatch[1]}    `;
    const conf = pkg.isDev ? ' conf="test->default"' : "";
    const tag = `${indent}<dependency org="${groupId}" name="${artifactId}" rev="${ver}"${conf}/>${eol}`;
    return content.replace(closeMatch[0], `${tag}${closeMatch[0]}`);
  }

  return content;
}

function toCatalogAlias(artifactId: string): string {
  return artifactId.replace(/[^a-zA-Z0-9-]+/g, "-").toLowerCase();
}

/**
 * Safely mutates Gradle Version Catalog (`gradle/libs.versions.toml`).
 */
export function mutateGradleCatalog(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const { groupId, artifactId, version } = parseJvmCoordinates(pkg);
  const alias = toCatalogAlias(artifactId);
  const gEsc = escapeRegex(groupId);
  const aEsc = escapeRegex(artifactId);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";

  const libLineRegex = new RegExp(
    `^([a-zA-Z0-9_-]+)\\s*=\\s*\\{[^\\r\\n]*(?:module\\s*=\\s*["']${gEsc}:${aEsc}["']|group\\s*=\\s*["']${gEsc}["'][^\\r\\n]*name\\s*=\\s*["']${aEsc}["'])[^\\r\\n]*\\}\\r?\\n?`,
    "m",
  );

  const match = content.match(libLineRegex);
  if (action === "remove") {
    if (!match) return content;
    const matchedLine = match[0];
    const verRefMatch = matchedLine.match(/version\.ref\s*=\s*["']([^"']+)["']/);
    let next = content.replace(matchedLine, "");
    if (verRefMatch?.[1]) {
      const refEsc = escapeRegex(verRefMatch[1]);
      if (!new RegExp(`version\\.ref\\s*=\\s*["']${refEsc}["']`).test(next)) {
        next = next.replace(new RegExp(`^${refEsc}\\s*=\\s*["'][^"']*["']\\r?\\n?`, "m"), "");
      }
    }
    return next;
  }

  const ver = version ?? "latest";
  if (match) {
    const matchedLine = match[0];
    const verRefMatch = matchedLine.match(/version\.ref\s*=\s*["']([^"']+)["']/);
    if (verRefMatch?.[1]) {
      const refEsc = escapeRegex(verRefMatch[1]);
      return content.replace(
        new RegExp(`^(${refEsc}\\s*=\\s*["'])([^"']*)(["'])`, "m"),
        `$1${ver}$3`,
      );
    }
    const directVerMatch = matchedLine.match(/(\bversion\s*=\s*["'])([^"']*)(["'])/);
    if (directVerMatch) {
      return content.replace(matchedLine, matchedLine.replace(directVerMatch[0], `$1${ver}$3`));
    }
    return content;
  }

  let next = content;
  const verKey = alias;
  if (/^\[versions\]/m.test(next)) {
    const verPropRegex = new RegExp(`^(${escapeRegex(verKey)}\\s*=\\s*["'])([^"']*)(["'])`, "m");
    if (verPropRegex.test(next)) {
      next = next.replace(verPropRegex, `$1${ver}$3`);
    } else {
      next = next.replace(
        /^\[versions\][ \t]*\r?\n?/m,
        (hdr) => `${hdr}${verKey} = "${ver}"${eol}`,
      );
    }
  } else {
    next = `[versions]${eol}${verKey} = "${ver}"${eol}${eol}${next}`;
  }

  const libEntry = `${alias} = { group = "${groupId}", name = "${artifactId}", version.ref = "${verKey}" }${eol}`;
  if (/^\[libraries\]/m.test(next)) {
    next = next.replace(/^\[libraries\][ \t]*\r?\n?/m, (hdr) => `${hdr}${libEntry}`);
  } else {
    const sep = next.endsWith("\n") ? eol : `${eol}${eol}`;
    next = `${next}${sep}[libraries]${eol}${libEntry}`;
  }

  return next;
}

/**
 * Safely mutates `build.gradle` (Groovy) or `build.gradle.kts` (Kotlin DSL).
 */
export function mutateGradleBuild(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
  isKotlinDsl = false,
): string {
  const coords = parseJvmCoordinates(pkg);
  const { groupId, artifactId, version } = coords;
  const coordPrefixEsc = escapeRegex(`${groupId}:${artifactId}`);

  const depRegex = new RegExp(
    `^[ \\t]*(?:testImplementation|implementation|api|compileOnly|runtimeOnly)\\s*(?:\\(\\s*)?["']${coordPrefixEsc}(?::([^"']*))?["']\\s*\\)?\\r?\\n?`,
    "m",
  );

  if (action === "remove") {
    return content.replace(depRegex, "");
  }

  const inferredRepo = inferJvmRepositoryKind(coords);
  const baseContent = inferredRepo
    ? ensureGradleRepository(content, inferredRepo, isKotlinDsl)
    : content;

  const ver = version ?? "latest.release";
  const existing = baseContent.match(depRegex);
  if (existing) {
    const updatedLine = existing[0].replace(
      new RegExp(`(["'])${coordPrefixEsc}(?::[^"']*)?(["'])`),
      `$1${groupId}:${artifactId}:${ver}$2`,
    );
    return baseContent.replace(existing[0], updatedLine);
  }

  const eol = baseContent.includes("\r\n") ? "\r\n" : "\n";
  const cfg = pkg.isDev ? "testImplementation" : "implementation";
  const lineBody = isKotlinDsl
    ? `${cfg}("${groupId}:${artifactId}:${ver}")`
    : `${cfg} '${groupId}:${artifactId}:${ver}'`;

  const depsBlockRegex = /^([ \t]*)dependencies\s*\{[\s\S]*?^\1\}/m;
  const blockMatch = baseContent.match(depsBlockRegex);
  if (blockMatch) {
    const blockIndent = blockMatch[1];
    const itemIndent = `${blockIndent}    `;
    const closeToken = `${blockIndent}}`;
    const lastIdx = blockMatch[0].lastIndexOf(closeToken);
    if (lastIdx !== -1) {
      const updatedBlock =
        `${blockMatch[0].slice(0, lastIdx)}` +
        `${itemIndent}${lineBody}${eol}` +
        `${blockMatch[0].slice(lastIdx)}`;
      return baseContent.replace(blockMatch[0], updatedBlock);
    }
  }

  const prefix = baseContent.endsWith("\n") ? eol : `${eol}${eol}`;
  return `${baseContent}${prefix}dependencies {${eol}    ${lineBody}${eol}}${eol}`;
}

/**
 * Safely mutates Scala sbt `build.sbt`.
 */
export function mutateSbtBuild(
  content: string,
  action: "add" | "remove",
  pkg: PackageSpec,
): string {
  const { groupId, artifactId, version } = parseJvmCoordinates(pkg);
  const gEsc = escapeRegex(groupId);
  const aEsc = escapeRegex(artifactId);

  const singleLineRegex = new RegExp(
    `^[ \\t]*libraryDependencies\\s*\\+=\\s*["']${gEsc}["']\\s*%{1,2}\\s*["']${aEsc}["']\\s*%\\s*["']([^"']+)["'](?:\\s*%\\s*Test)?\\r?\\n?`,
    "m",
  );
  const tupleEntryRegex = new RegExp(
    `^[ \\t]*["']${gEsc}["']\\s*%{1,2}\\s*["']${aEsc}["']\\s*%\\s*["']([^"']+)["'](?:\\s*%\\s*Test)?,?\\r?\\n?`,
    "m",
  );

  if (action === "remove") {
    return content.replace(singleLineRegex, "").replace(tupleEntryRegex, "");
  }

  const ver = version ?? "latest.integration";
  const verReplaceRegex = new RegExp(`(["']${aEsc}["']\\s*%\\s*["'])([^"']+)(["'])`);
  const singleExisting = content.match(singleLineRegex);
  if (singleExisting) {
    const updated = singleExisting[0].replace(verReplaceRegex, `$1${ver}$3`);
    return content.replace(singleExisting[0], updated);
  }

  const tupleExisting = content.match(tupleEntryRegex);
  if (tupleExisting) {
    const updated = tupleExisting[0].replace(verReplaceRegex, `$1${ver}$3`);
    return content.replace(tupleExisting[0], updated);
  }

  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const testSuffix = pkg.isDev ? " % Test" : "";
  const seqMatch = content.match(/libraryDependencies\s*\+\+=\s*Seq\s*\(([\s\S]*?)\)/);
  if (seqMatch) {
    const inner = seqMatch[1];
    const hasItems = inner.trim().length > 0;
    const normalizedInner = hasItems ? `${inner.replace(/[,\s]+$/, "")},${eol}` : eol;
    const entry = `  "${groupId}" %% "${artifactId}" % "${ver}"${testSuffix}${eol}`;
    return content.replace(seqMatch[0], `libraryDependencies ++= Seq(${normalizedInner}${entry})`);
  }

  const newLine = `libraryDependencies += "${groupId}" %% "${artifactId}" % "${ver}"${testSuffix}${eol}`;
  const sep = content.length === 0 || content.endsWith("\n") ? "" : eol;
  return `${content}${sep}${newLine}`;
}
