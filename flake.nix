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
            nodejs_26
            jq
            parallel
            typos
          ];

          shellHook = ''
            echo "=== LLM Model Detection Mini-Suite ==="
            echo "node:    $(node --version 2>&1)"
            echo "jq:    $(jq --version 2>&1)"
            echo ""
            echo "Available commands:"
            echo "  node --experimental-strip-types scripts/run-suite.ts   Run the full suite"
            echo "  node --experimental-strip-types scripts/scoring.ts     Score results"
            echo "  node --experimental-strip-types scripts/compare.ts     Compare outputs"
          '';
        };
      }
    );
}
