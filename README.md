# LLM Model Detection Mini-Suite

Reproducible black-box evaluation suite to determine whether an API provider is serving the claimed model or a substitute.

## Overview

The suite compares **behavioral fingerprints** of a provider model against known baselines using four test categories:

| Category | Weight | Prompts | Purpose |
|---|---|---|---|
| Constraint Following | 30% | 25 | Measures instruction hierarchy compliance |
| Long-Context Recall | 25% | 15 | Detects fake or degraded context windows |
| Coding Differential | 35% | 30 | Behavioral similarity via real coding tasks |
| Style Fingerprinting | 10% | 15 | Compares latent formatting behavior |

## Quick Start

```sh
# Enter dev environment
nix develop

# Install dependencies
npm install

# Run the full suite
npx tsx scripts/run-suite.ts

# Score results
npx tsx scripts/scoring.ts
```

## Usage

### Run full suite
```sh
npx tsx scripts/run-suite.ts
```

### Run single category
```sh
npx tsx scripts/run-category.ts <provider-name> <category>
# Example: npx tsx scripts/run-category.ts openai constraints
```

### Compare two providers
```sh
npx tsx scripts/compare.ts <baseline> <candidate> [category]
# Example: npx tsx scripts/compare.ts openai/gpt-4o suspected-provider/gpt-4o
```

### Score results
```sh
npx tsx scripts/scoring.ts
```

## Configuration

Edit `configs/provider.json` to define the providers and models to test. The first entry is treated as the baseline (claimed model). Subsequent entries are candidates for comparison.

Edit `configs/models.json` to adjust generation parameters and category weights.

## Project Structure

```
mini-suite/
├── flake.nix              # Nix dev shell
├── package.json           # Dependencies (tsx, typescript)
├── configs/
│   ├── provider.json      # Provider/model definitions
│   ├── models.json        # Generation params + category weights
│   └── run-config.json    # Execution settings
├── prompts/
│   ├── constraints/       # 25 constraint-following prompts
│   ├── long-context/      # 15 long-context recall prompts
│   ├── coding/            # 30 coding differential prompts
│   └── style/             # 15 style fingerprinting prompts
├── scripts/
│   ├── run-suite.ts       # Main orchestrator
│   ├── run-category.ts    # Single-category runner
│   ├── compare.ts         # Pairwise comparison
│   └── scoring.ts         # Scoring + report generation
├── outputs/
│   ├── raw/               # Raw model responses (JSON)
│   ├── scored/            # Scored results
│   └── reports/           # Final reports
└── datasets/              # Reserved for future datasets
```
