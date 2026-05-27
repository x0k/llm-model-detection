# LLM Model Detection Mini-Suite

Reproducible black-box evaluation suite to determine whether an API provider is serving the claimed model or a substitute.

## Overview

The suite compares **behavioral fingerprints** of a provider model against known baselines using four test categories:

| Category | Weight | Prompts | Purpose |
|---|---|---|---|
| Constraint Following | 30% | 4 | Measures instruction hierarchy compliance |
| Long-Context Recall | 25% | 3 | Detects fake or degraded context windows |
| Coding Differential | 35% | 4 | Behavioral similarity via real coding tasks |
| Style Fingerprinting | 10% | 3 | Compares latent formatting behavior |

**Total: 14 prompts × N models = 14N API calls**

## Quick Start

```sh
nix develop
npm install
node --experimental-strip-types scripts/run-suite.ts
node --experimental-strip-types scripts/scoring.ts
```

## Usage

### Run full suite
```sh
node --experimental-strip-types scripts/run-suite.ts
```

### Run single category
```sh
node --experimental-strip-types scripts/run-category.ts <provider-name> <category>
# Example: node --experimental-strip-types scripts/run-category.ts freemodel constraints
```

### Compare two providers
```sh
node --experimental-strip-types scripts/compare.ts <baseline> <candidate> [category]
# Example: node --experimental-strip-types scripts/compare.ts freemodel/gpt-5.5 opencode/deepseek-v4-flash-free
```

### Retry failed cases
```sh
node --experimental-strip-types scripts/retry-failed.ts
```

### Score results
```sh
node --experimental-strip-types scripts/scoring.ts
```

## Drivers

The suite is backend-agnostic. Each provider entry in `configs/provider.json` specifies a **driver** that handles model access:

| Driver | Description | SDK |
|---|---|---|
| `opencode` | Calls models via OpenCode CLI (default) | — |
| `codex` | Calls models via Codex CLI | — |
| `openai` | Calls OpenAI API directly | `openai` (optional) |
| `http` | Generic OpenAI-compatible HTTP endpoint | `fetch` (built-in) |

### Driver options

Options can be set per-provider (in `provider.json`) or globally (in `run-config.json` under `drivers`):

```json
{
  "name": "my-model",
  "model": "gpt-4o",
  "driver": "openai",
  "options": {
    "apiKeyEnv": "MY_API_KEY",
    "baseURL": "https://my-endpoint.com/v1"
  }
}
```

Per-provider options override global driver defaults.

## Report Result

After running the suite, `node --experimental-strip-types scripts/scoring.ts` produces a report like:

```
LLM Model Detection - Evaluation Report
========================================

Providers Tested:
  freemodel/gpt-5.5
  codex/gpt-5.5
  codex/gpt-5.4-mini
  opencode/deepseek-v4-flash-free
  opencode/nemotron-3-super-free

Per-Provider Scores:
--------------------

freemodel/gpt-5.5:
  Overall Score: 100.0%
  Total Cost:    $0.000200
  constraints: 100.0% pass rate, 120 avg tokens
  long-context: 100.0% pass rate, 45 avg tokens
  coding: 100.0% pass rate, 310 avg tokens
  style: 100.0% pass rate, 85 avg tokens

Behavioral Similarity Analysis:
-------------------------------

codex/gpt-5.5 vs freemodel/gpt-5.5:
  Overall Similarity: 94.2%
  constraints: 96.1%
  long-context: 91.7%
  coding: 93.5%
  style: 95.6%

codex/gpt-5.4-mini vs freemodel/gpt-5.5:
  Overall Similarity: 82.4%
  constraints: 78.3%
  long-context: 85.1%
  coding: 80.2%
  style: 89.7%

=== CONCLUSION ===

Claimed model: freemodel/gpt-5.5

Observed behavior:
  Closest match -> codex/gpt-5.5 (94.2%)

All comparisons:
  codex/gpt-5.5: 94.2%
  codex/gpt-5.4-mini: 82.4%
  opencode/deepseek-v4-flash-free: 71.3%
  opencode/nemotron-3-super-free: 65.8%
```

## Configuration

**`configs/provider.json`** — define providers and models to test. Each entry has:
- `name` — logical name for the provider
- `model` — model identifier (passed to the driver)
- `driver` — which driver to use (`opencode`, `codex`, `openai`, or `http`)
- `options` — driver-specific config (API key env vars, base URLs, etc.)
- `description` — human-readable note

The first entry is treated as the baseline (claimed model). Subsequent entries are candidates for comparison.

**`configs/models.json`** — generation parameters and category weights.

**`configs/run-config.json`** — execution settings (retries, timeouts) and global driver defaults.

## Project Structure

```
.
├── flake.nix              # Nix dev shell
├── package.json           # Dependencies
├── configs/
│   ├── provider.json      # Provider/model definitions with drivers
│   ├── models.json        # Generation params + category weights
│   └── run-config.json    # Execution settings + driver configs
├── prompts/
│   ├── constraints/       # 4 constraint-following prompts
│   ├── long-context/      # 3 long-context recall prompts
│   ├── coding/            # 4 coding differential prompts
│   └── style/             # 3 style fingerprinting prompts
├── scripts/
│   ├── drivers/           # Model driver adapters
│   │   ├── types.ts       # Shared interfaces
│   │   ├── index.ts       # Driver registry
│   │   ├── opencode.ts    # OpenCode CLI driver
│   │   ├── codex.ts       # Codex CLI driver
│   │   ├── openai.ts      # OpenAI SDK driver
│   │   └── http.ts        # Generic HTTP driver
│   ├── run-suite.ts       # Main orchestrator
│   ├── run-category.ts    # Single-category runner
│   ├── retry-failed.ts    # Retry only failed cases
│   ├── compare.ts         # Pairwise comparison
│   └── scoring.ts         # Scoring + report generation
├── outputs/
│   ├── raw/               # Raw model responses (JSON)
│   ├── scored/            # Scored results
│   └── reports/           # Final reports
└── datasets/              # Reserved for future datasets
```
