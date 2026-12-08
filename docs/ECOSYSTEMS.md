# Supported Ecosystems (60 Built-in + Custom `poly.toml` Plugins)

Every ecosystem below works uniformly via `poly add <eco>:<pkg>`, `poly remove <eco>:<pkg>`, `poly update`, `poly audit`, `poly outdated`, and `poly which <eco>`.

| Category                   | Built-in Ecosystems (`poly which <eco>`)                                                                   | Key Manifests, Registries & Capabilities                                                                                                                                               |
| :------------------------- | :--------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **JS / TS & Mobile**       | `npm`, `jsr`, `expo`, `swift`, `cocoapods`, `carthage`                                                     | `package.json`, `deno.json`, `app.json` / `app.config.*` (Expo SDK checks), `Package.swift`, `Podfile`, `Cartfile`                                                                     |
| **Python & Data**          | `pypi`, `conda`, `cran`, `bioconductor`, `julia`                                                           | `uv`/`pip`, `mamba`/`conda`, `DESCRIPTION`, `renv.lock`, `BiocManager`, `Project.toml`                                                                                                 |
| **Systems & Compiled**     | `cargo`, `go`, `nuget`, `conan`, `vcpkg`, `meson`, `zig`, `nimble`, `opam`, `dub`, `fpm`                   | `Cargo.toml`, `go.mod`, `*.csproj`, `build.zig.zon` (ZON AST + `.fingerprint`), `*.nimble`, `*.opam`, `dub.json`/`dub.sdl`, `fpm.toml`                                                 |
| **JVM & BEAM**             | `maven`, `gradle`, `sbt`, `clojars`, `hex`, `rebar3`                                                       | `pom.xml`, `build.gradle(.kts)`, `libs.versions.toml` + **Google Android Maven** & **JitPack**, `deps.edn`/`project.clj`, `mix.exs`                                                    |
| **Scripting & Functional** | `composer`, `gem`, `pub`, `cpan`, `luarocks`, `hackage`, `stackage`, `shards`, `haxelib`, `elm`, `pursuit` | `composer.json`, `Gemfile`, `pubspec.yaml`, `*.cabal`, `stack.yaml` (LTS/Nightly), `shard.yml`, `haxelib.json`, `elm.json`, `spago.yaml`                                               |
| **Editors & AI / MCP**     | `vscode`, `openvsx`, `mcp`                                                                                 | `.vscode/extensions.json`, VS Code Marketplace Gallery, Open VSX, `server.json`, `.mcp.json`, Official MCP Registry                                                                    |
| **Containers & Cloud IaC** | `docker` (`oci`), `terraform` (`tofu`), `helm`, `ansible`                                                  | `Dockerfile` / `compose.yaml` (OCI v2 digest API), `*.tf` HCL / `.terraform.lock.hcl` (OpenTofu/Terraform), `Chart.yaml` / Artifact Hub, `requirements.yml`                            |
| **Game Engines**           | `openupm`, `godot`                                                                                         | Unity `Packages/manifest.json` (`package.openupm.com`), `project.godot` + `addons/*/plugin.cfg` (Godot Asset Library)                                                                  |
| **Reproducible Builds**    | `bcr`, `nix`, `guix`                                                                                       | `MODULE.bazel` Starlark (`bcr.bazel.build`), `flake.nix` + `flake.lock` graph parser, `manifest.scm` / `channels.scm`                                                                  |
| **OS Package Managers**    | `homebrew`, `macports`, `scoop`, `winget`, `chocolatey`, `apt`, `dnf`, `pacman`, `apk`                     | `Brewfile`, `Portfile`, `scoopfile.json`, `packages.winget`, `packages.config`, `Aptfile` (OSV Debian), `rpms.in.yaml` (OSV Red Hat), `PKGBUILD` / AUR RPC v5, `APKBUILD` (OSV Alpine) |

## Extending with Custom Engines (`poly.toml`)

Define organization-specific package managers directly in `poly.toml`:

```toml
[engines.custom.bazel_internal]
manifests = ["BUILD.bazel"]
command = "bazel"
add = "add {{package}}"
```
