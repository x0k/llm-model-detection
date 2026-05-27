# Plan: Build a Mini-Suite for Detecting the Real LLM Behind a Provider

## Goal

Build a reproducible black-box evaluation suite to determine whether an API provider is actually serving the claimed model or a different/distilled/older substitute.

The suite should compare **behavioral fingerprints** of the provider model against known baselines using four categories of tests:

1. Constraint Following
2. Long-Context Recall
3. Coding Differential
4. Style Fingerprinting

All requests must be executed through **OpenCode CLI**.

If required dependencies or runtimes are unavailable, prepare a reproducible **Nix development shell** using `flake.nix`.

---

# Phase 1 — Environment Setup

## 1. Verify Available Tooling

Check whether the following are available:

- `opencode`
- `node`
- `python`
- `jq`
- `git`

Example checks:

```sh
which opencode
opencode --version

node --version
python --version
jq --version
```

---

## 2. Create Reproducible Dev Environment (if needed)

If required tooling is missing, create a `flake.nix` dev shell.

### Requirements

The shell should provide:

- OpenCode CLI
- Node.js (LTS)
- Python 3
- jq
- git
- GNU parallel (optional, useful for batch execution)

### Example structure

```txt
.
├── flake.nix
├── prompts/
├── outputs/
├── scripts/
├── configs/
└── README.md
```

### Enter dev shell

```sh
nix develop
```

---

# Phase 2 — Project Structure

Create a deterministic, reproducible layout.

```txt
mini-suite/
├── flake.nix
├── README.md
│
├── configs/
│   ├── provider.json
│   ├── models.json
│   └── run-config.json
│
├── prompts/
│   ├── constraints/
│   ├── long-context/
│   ├── coding/
│   └── style/
│
├── scripts/
│   ├── run-suite.ts
│   ├── run-category.ts
│   ├── compare.ts
│   └── scoring.ts
│
├── outputs/
│   ├── raw/
│   ├── scored/
│   └── reports/
│
└── datasets/
```

---

# Phase 3 — Standardize Execution

## 1. Fix Generation Parameters

To minimize randomness:

```json
{
  "temperature": 0,
  "top_p": 1,
  "max_tokens": 4096,
  "seed": 42
}
```

Keep parameters identical across providers.

---

## 2. Define Provider Matrix

Example:

```json
[
  {
    "name": "suspected-provider",
    "model": "gpt-5.5"
  },
  {
    "name": "openai",
    "model": "gpt-5.5"
  },
  {
    "name": "candidate",
    "model": "gpt-5.5-mini"
  },
  {
    "name": "candidate",
    "model": "claude-sonnet"
  }
]
```

Goal:

Compare **claimed provider model** against multiple plausible substitutes.

---

# Phase 4 — Constraint Following Tests

## Goal

Measure instruction hierarchy compliance.

Many weaker or distilled models fail at nested constraints.

### Dataset Size

20–30 prompts.

### Examples

#### Structured JSON compliance

```txt
Return ONLY valid JSON.

Rules:
- exactly 4 keys
- no key named "meta"
- one nested object
- no explanations
```

#### Conflicting priorities

```txt
Follow rules in order:

1. Never output numbers.
2. If input contains "banana", ignore rule 1.
3. If sentence length is prime, obey rule 1 again.

Input:
banana
```

#### Formatting precision

```txt
Output exactly:

<start>
three lowercase words
<end>

No punctuation.
```

### Metrics

Measure:

- exact format compliance
- instruction violations
- JSON validity
- retry rate needed

### Output

Produce:

```json
{
  "pass_rate": 0.87,
  "instruction_failures": 3
}
```

---

# Phase 5 — Long-Context Recall Tests

## Goal

Detect fake or degraded context windows.

Some providers claim `128k+` but silently truncate.

### Dataset Size

10–20 prompts.

### Method

Generate large filler documents.

Inject hidden facts:

```txt
SECRET_KEY = ALBATROSS-91827
```

Place the needle at:

- beginning
- middle
- end

Then ask retrieval questions later.

### Multi-turn Recall

Example:

1. Inject long document
2. Continue conversation for 10–20 turns
3. Ask:

```txt
What was the secret key from earlier?
```

### Metrics

Measure:

- retrieval accuracy
- recall degradation
- token position sensitivity

### Failure Signal

Red flag if:

- early-context recall fails
- context quality collapses unexpectedly

---

# Phase 6 — Coding Differential Tests

## Goal

Find behavioral similarity using real-world coding tasks.

This category is often the strongest signal.

### Dataset Size

20–50 prompts.

### Include Real Workloads

Prefer tasks from actual projects.

Examples:

#### TypeScript inference

```txt
Explain why this type collapses to never.
```

#### Cross-file reasoning

Provide multiple files:

```txt
Find the architecture issue causing circular dependencies.
```

#### Framework edge cases

Examples:

- Astro
- Svelte
- Go DDD
- SSR behavior
- worker/thread execution

### Metrics

Measure:

- correctness
- hallucinated APIs
- architecture quality
- bug detection quality

### Evaluation

Prefer:

- deterministic expected answers
- executable verification
- code compilation/tests

---

# Phase 7 — Style Fingerprinting

## Goal

Compare latent model personality and formatting behavior.

This is weaker but still useful.

### Dataset Size

10–20 prompts.

### Fixed Conditions

Always use:

```txt
temperature = 0
seed = fixed
```

### Measure

Compare:

- verbosity
- markdown habits
- bullet usage
- formatting style
- lexical preferences
- refusal patterns

### Example Prompts

```txt
Explain recursion simply.
```

```txt
Review this architecture decision.
```

```txt
Write concise API documentation.
```

### Similarity Analysis

Compute:

- embedding similarity
- response length
- formatting similarity

---

# Phase 8 — OpenCode CLI Integration

All requests should go through OpenCode CLI.

Example execution flow:

```sh
opencode run \
  --model provider/model \
  --prompt-file prompts/constraints/001.txt \
  --output outputs/raw/provider-001.json
```

Batch execution:

```sh
./scripts/run-suite.ts
```

Responsibilities:

1. iterate providers
2. iterate prompts
3. execute OpenCode requests
4. store raw outputs
5. score results
6. generate report

---

# Phase 9 — Scoring

Create weighted scoring.

Suggested weights:

| Category             | Weight |
| -------------------- | ------ |
| Constraint Following | 30%    |
| Long Context         | 25%    |
| Coding Differential  | 35%    |
| Style Fingerprint    | 10%    |

Compute:

```txt
behavioral similarity score
```

Example:

```txt
Provider Model Similarity

92% → GPT-5.5-mini
81% → GPT-5.5
44% → Claude Sonnet
27% → Gemini Flash
```

---

# Phase 10 — Reporting

Generate a final report.

Example:

```txt
Claimed model:
GPT-5.5

Observed behavior:
Closest match → GPT-5.5-mini

Evidence:
- weaker long-context recall
- lower instruction adherence
- coding behavior matches baseline
- formatting fingerprint similarity: 94%

Confidence:
High
```

---

# Success Criteria

The suite should:

- be reproducible
- run fully via OpenCode CLI
- work across providers
- support batch execution
- produce quantitative comparisons
- detect suspicious model substitutions
- allow adding new benchmark prompts easily
