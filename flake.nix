{
  description = "LLM Model Detection Mini-Suite - Reproducible evaluation environment";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = import nixpkgs { inherit system; };
      in
      {
        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            opencode
            nodejs_22
            python3
            jq
            git
            parallel
            typos
          ];

          shellHook = ''
            echo "=== LLM Model Detection Mini-Suite ==="
            echo "opencode: $(opencode --version 2>&1)"
            echo "node:    $(node --version 2>&1)"
            echo "python:  $(python --version 2>&1)"
            echo "jq:      $(jq --version 2>&1)"
            echo ""
            echo "Available commands:"
            echo "  npx tsx scripts/run-suite.ts   Run the full suite"
            echo "  npx tsx scripts/scoring.ts      Score results"
            echo "  npx tsx scripts/compare.ts      Compare outputs"
          '';
        };
      }
    );
}
