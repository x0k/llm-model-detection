# LLM Model Detection Mini-Suite

Reproducible black-box evaluation suite to determine whether an API provider is serving the claimed model or a substitute.

## Overview

The suite compares **behavioral fingerprints** of a provider model against known baselines using four test categories:

| Category             | Weight | Prompts | Purpose                                     |
| -------------------- | ------ | ------- | ------------------------------------------- |
| Constraint Following | 30%    | 4       | Measures instruction hierarchy compliance   |
| Long-Context Recall  | 25%    | 3       | Detects fake or degraded context windows    |
| Coding Differential  | 35%    | 4       | Behavioral similarity via real coding tasks |
| Style Fingerprinting | 10%    | 3       | Compares latent formatting behavior         |

**Total: 14 prompts × N models = 14N API calls**

## Quick Start

```sh
nix develop
npm install
node scripts/run-suite.ts
node scripts/scoring.ts
```

## Usage

### Run full suite

```sh
node scripts/run-suite.ts
```

### Run single category

```sh
node scripts/run-category.ts <provider-name> <category>
# Example: node scripts/run-category.ts freemodel constraints
```

### Compare two providers

```sh
node scripts/compare.ts <baseline> <candidate> [category]
# Example: node scripts/compare.ts freemodel/gpt-5.5 opencode/deepseek-v4-flash-free
```

### Retry failed cases

```sh
node scripts/retry-failed.ts
```

### Score results

```sh
node scripts/scoring.ts
```

## Drivers

The suite is backend-agnostic. Each provider entry in `configs/provider.json` specifies a **driver** that handles model access:

| Driver     | Description                             | SDK                 |
| ---------- | --------------------------------------- | ------------------- |
| `opencode` | Calls models via OpenCode CLI (default) | —                   |
| `codex`    | Calls models via Codex CLI              | —                   |
| `openai`   | Calls OpenAI API directly               | `openai` (optional) |
| `http`     | Generic OpenAI-compatible HTTP endpoint | `fetch` (built-in)  |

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

## Scoring

The similarity between two models is computed from four signals:

| Signal        | Weight | Method                                                                   |
| ------------- | ------ | ------------------------------------------------------------------------ |
| **Lexical**   | 30%    | Jaccard similarity of word sets                                          |
| **Length**    | 15%    | Ratio of shorter/longer response lengths                                 |
| **Format**    | 10%    | Code blocks, lists, headers, bullets                                     |
| **Embedding** | 45%    | Cosine similarity of TF-IDF vectors (or OpenAI `text-embedding-3-small`) |

By default, embeddings use TF-IDF (no API key needed). Set `EMBEDDING_METHOD=openai` and `OPENAI_API_KEY` to use OpenAI embeddings for higher semantic accuracy:

```sh
EMBEDDING_METHOD=openai node scripts/scoring.ts
```

## Report Result

After running the suite, `node scripts/scoring.ts` produces a conclusion like:

```
=== CONCLUSION ===

Claimed model: freemodel/gpt-5.5

Observed behavior:
  Closest match -> codex/gpt-5.5 (57.5%)

All comparisons:
  codex/gpt-5.5: 57.5%
  opencode/deepseek-v4-flash-free: 34.0%
  codex/gpt-5.4-mini: 31.0%
  opencode/nemotron-3-super-free: 29.7%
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
