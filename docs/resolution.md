# Entity Resolution Pipeline

AtlasL2 maps raw multi-source language and territory datasets into one canonical, living **ISO 639-3** × **ISO 3166-1 alpha-3** dataset with a unified resolution pipeline.

## Overall Data Flow

```mermaid
flowchart LR
  Raw["Raw Sources\nSIL, Glottolog, CLDR,\nWorld Bank, Joshua Project"] --> S1["Step 1: Gather &\nNormalise"]
  S1 --> S2["Step 2: Macrolanguage &\nEntity Resolution"]
  S2 --> S3["Step 3: Reconciliation,\nGuardrails & Triage"]
  S3 --> S4["Step 4: Runtime\nCompilation"]
  S4 --> Runtime["Server CSR / Metadata\n+ Provenance SQLite"]
```

## Pipeline Steps

### Step 1 — Source Gathering & Lossless Normalisation
Fetches and caches static open sources, builds canonical language and territory spines, and emits uniform per-source observations with raw codes and diagnostic flags intact. No conflicts or macrolanguages are resolved here.

### Step 2 — Macrolanguage & Entity Resolution
Applies deterministic macrolanguage routing keyed by `(code, script, country)`, resolves remaining unmapped codes via alias lookup and closed-world LLM selection from country-valid candidates, and filters to individual living ISO 639-3 languages.

### Step 3 — Conflict Reconciliation, Guardrails & Triage
Reconciles multi-source overlaps by source tier, applies endangerment guards to ethnic-proxy speaker estimates and hard population ceilings, runs targeted search grounding only on major lingua-franca gaps, and routes ambiguous or divergent rows through a CLI triage log.

### Step 4 — Runtime Compilation
Exports clean country/language metadata and speaker matrices for the server's in-memory CSR engine, plus a read-only SQLite store for cold provenance lookups.

---

## Step 1 Architecture

### Inputs

| Source | Role |
|---|---|
| SIL ISO 639-3 | Canonical language codes, macrolanguage links, and 1-to-1 retirements |
| Glottolog CLDF | Language family taxonomy, coordinates, countries, and endangerment status (`aes`) |
| Unicode CLDR | Territory code mappings, fallback populations, language aliases, and literate speaker estimates |
| World Bank | Primary country populations and GDP indicators |
| Joshua Project | People-group-level L1 speaker proxies mapped by country and language |

### Transforms

#### Languages
Retains all active SIL codes, attaches macrolanguage member links and 1-to-1 retirements, and joins Glottolog taxonomy, geography, and endangerment labels.

#### Territories
Filters World Bank regional aggregates against CLDR territory code mappings, falls back to CLDR population where World Bank data is absent, and constructs a unified FIPS-10 to ISO 3166-1 alpha-3 lookup.

#### Observations
Splits script subtags, normalizes CLDR aliases and ISO 639-1 codes without collapsing valid individual ISO 639-3 codes, aggregates Joshua Project people-group rows per `(country, language)`, and attaches diagnostic flags (`macrolanguage`, `retired_mapped`, `unmapped_code`, `unmapped_country`).

### Staged Outputs

| File | Contents |
|---|---|
| `languages.json` | Canonical language spine keyed by ISO 639-3 |
| `territories.json` | Unified territory metadata keyed by ISO 3166-1 alpha-3 |
| `observations.json` | Flat, uniform per-source `(country, language)` speaker records |
