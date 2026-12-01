{
  description = "js-test-runner-competition: the pinned environment the benchmark runs in";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "aarch64-darwin"
        "x86_64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      toolchain = builtins.fromJSON (builtins.readFile ./toolchain.json);

      # uf ships prebuilt binaries only (https://github.com/ubugeeei-prod/uf/releases).
      ufVersion = "0.51.1";
      ufReleases = {
        aarch64-darwin = {
          target = "aarch64-apple-darwin";
          hash = "sha256-toRw1fqQ+R+nvap4f/oM4J2ykI1IKxe7PyyD2iPduOM=";
        };
        x86_64-darwin = {
          target = "x86_64-apple-darwin";
          hash = "sha256-jPPjEgH9AqbOU0RL5U8XpD+CU7J8QVVR7cevy+vooX8=";
        };
        aarch64-linux = {
          target = "aarch64-unknown-linux-gnu";
          hash = "sha256-/70P4TL073z5s/RFvPrHDze46C31mJ4YK60FAVAvdEQ=";
        };
        x86_64-linux = {
          target = "x86_64-unknown-linux-gnu";
          hash = "sha256-0PiuA/679ojXjR4ztlhlA5e8YBf0eGEVOG2jCbO+mKU=";
        };
      };
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          release = ufReleases.${pkgs.stdenv.hostPlatform.system};
        in
        {
          node = pkgs.stdenvNoCC.mkDerivation {
            pname = "nodejs";
            version = toolchain.node.version;
            dontStrip = true;
            src = pkgs.fetchurl toolchain.node.platforms.${pkgs.stdenv.hostPlatform.system};
            nativeBuildInputs = pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.autoPatchelfHook ];
            buildInputs = pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.stdenv.cc.cc.lib ];
            installPhase = ''
              mkdir -p $out
              cp -r bin include lib share $out/
            '';
          };

          bun = pkgs.stdenvNoCC.mkDerivation {
            pname = "bun";
            version = toolchain.bun.version;
            dontStrip = true;
            src = pkgs.fetchurl toolchain.bun.platforms.${pkgs.stdenv.hostPlatform.system};
            nativeBuildInputs = [ pkgs.unzip ] ++ pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.autoPatchelfHook ];
            buildInputs = pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.stdenv.cc.cc.lib ];
            installPhase = ''
              mkdir -p $out/bin
              cp bun $out/bin/bun
              ln -s bun $out/bin/bunx
            '';
          };

          uf = pkgs.stdenvNoCC.mkDerivation {
            pname = "uf";
            version = ufVersion;
            src = pkgs.fetchurl {
              url = "https://github.com/ubugeeei-prod/uf/releases/download/uf%40${ufVersion}/uf-${release.target}.tar.gz";
              inherit (release) hash;
            };
            sourceRoot = ".";
            nativeBuildInputs = pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.autoPatchelfHook ];
            buildInputs = pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.stdenv.cc.cc.lib ];
            installPhase = ''
              mkdir -p $out
              cp -r bin $out/bin
            '';
          };

        }
      );

      devShells = forAllSystems (
        pkgs:
        let
          own = self.packages.${pkgs.stdenv.hostPlatform.system};
        in
        {
          default = pkgs.mkShell {
            packages = [
              own.node
              pkgs.pnpm
              own.bun
              pkgs.deno
              own.uf
              # `time -p`: total CPU time of a benchmark run, waited-for child processes included
              pkgs.time
              (pkgs.python3.withPackages (p: [ p.matplotlib ]))
            ];
            # The lockfile pins Playwright and its exact Chromium revision. Its download is shared
            # by every runner, including uf, rather than using an older nixpkgs browser revision.
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
            # scripts/bench.ts runs these instead of looking for its own copies.
            REPRO_BUN = "${own.bun}/bin/bun";
            REPRO_DENO = "${pkgs.deno}/bin/deno";
            REPRO_UF = "${own.uf}/bin/uf";
            REPRO_TIME = "${pkgs.time}/bin/time";
            REPRO_ENVIRONMENT = "nix";
            # `vp` (Vite+) and the test runners come from the lockfile: installed on first entry, and
            # node_modules/.bin goes first on PATH, so every command below is `vp …` / `vpr …`.
            shellHook = ''
              export PATH="$PWD/node_modules/.bin:$PATH"
              export PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/ms-playwright"
              if [ ! -d node_modules/.pnpm ]; then pnpm install --frozen-lockfile; fi
            '';
          };
        }
      );
    };
}
