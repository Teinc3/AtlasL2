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
Applies deterministic macrolanguage routing from `macrolanguage_policy.json` keyed by `(code, script, country)`, deduplicates multi-script and retirement collisions, and filters to individual living ISO 639-3 languages.

### Step 3 — Conflict Reconciliation, Guardrails & Triage
Rescales CLDR totals to World Bank territory populations, drops Joshua Project–only extinct rows (`aes_level === 6`), flags divergent or endangered pairs, and replays checked-in `reconcile_decisions.json` overrides with cited `source` metadata.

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
Retains all active SIL codes, links active-only macrolanguage members (dropping retired `I_Status = R` rows) and 1-to-1 retirements (e.g. `mol` → `ron`; multi-target splits like `hbs` are skipped), and joins Glottolog taxonomy, geography, and endangerment labels (`aes`), preferring `Level = language` over `dialect` (e.g. `eng` → `stan1293`).

#### Territories
Filters World Bank regional aggregates (e.g. `WLD`) against CLDR territory code mappings, falls back to CLDR population where World Bank data is absent (e.g. `TWN`, `GLP`), and constructs a unified FIPS-10 to ISO 3166-1 alpha-3 lookup in two passes.

| Edge Case | Example | Handling |
|---|---|---|
| Alpha-3 override | `XK` (CLDR maps to `XKK`) | Remapped to `XKX` during code-mapping ingestion |
| FIPS-10 vs alpha-2 collision | `CH` (`CHE` vs `CHN`), `GM` (`GMB` vs `DEU`), `AU` (`AUS` vs `AUT`) | Pass 1 defaults to alpha-2 when `_fips10` is omitted; pass 2 overwrites with explicit `_fips10` |
| Joshua Project FIPS overrides | `XP` → `PSE`, `KV` → `XKX`, `RI` → `SRB` | Explicit override map applied after CLDR passes |

#### Observations
Splits script subtags, normalises CLDR aliases and ISO 639-1 codes while skipping `_reason: "macrolanguage"` aliases (so valid individual codes stay intact), slices Joshua Project PGIC CSV banners at `ROG3,` with `relax_column_count` for trailing footers, sums people-group rows per `(country, language)`, and attaches diagnostic flags without dropping conflicts.

| Pattern | Example | Result |
|---|---|---|
| Script split + macrolanguage flag | `uz_Arab` (CLDR) | `iso3: uzb`, `script: Arab`, `flags: [macrolanguage]` |
| Individual code preserved | `cmn`, `arb`, `pes` (CLDR) | Kept as-is (`_reason: "macrolanguage"` aliases skipped) |
| Deprecated alias | `iw` (CLDR) | `iso3: heb`, `flags: []` |
| 1-to-1 retirement | `mol` (CLDR), `nte` (JP) | `iso3: ron` / `eko`, `flags: [retired_mapped]` |
| Unmapped diagnostic passthrough | `xxx` (JP), `kro` (CLDR) | Kept with `flags: [unmapped_code]` for Step 2 |

### Staged Outputs

| File | Contents |
|---|---|
| `languages.json` | Canonical language spine keyed by ISO 639-3 |
| `territories.json` | Unified territory metadata keyed by ISO 3166-1 alpha-3 |
| `observations.json` | Flat, uniform per-source `(country, language)` speaker records |

## Step 2 Architecture

### Inputs

| Source | Role |
|---|---|
| `staged/languages.json` | Active SIL codes, macrolanguage member links, and `scope` / `language_type` metadata |
| `staged/territories.json` | Unified territory spine with World Bank and CLDR fallback populations |
| `staged/observations.json` | Lossless per-source observations with raw language codes, scripts, and flags |
| `macrolanguage_policy.json` | Checked-in deterministic routing and drop rules for living macrolanguages |
| `countries-list` | Canonical English territory names for World Bank omissions |

### Transforms

#### Policy Validation
Runs fail-closed before transformation: every living macrolanguage observed in `staged/observations.json` must have a policy entry, and every non-null `default` or rule `target` must be an active living individual ISO 639-3 member of that macrolanguage.

#### Languages
Filters `languages.json` strictly to living individual ISO 639-3 codes (`scope === 'I'` and `language_type === 'L'`), dropping macrolanguages (`fas`, `zho`) and non-living codes (historical `san`/`lat`, extinct `cop`, constructed `epo`, special `und`).

#### Territories
Preserves all territory records and backfills missing `name` values from `countries-list` (e.g. `TWN` → `Taiwan`, `GLP` → `Guadeloupe`), with an inline fallback for map-present exceptionally reserved codes (`CP` → `Clipperton Island`).

#### Observation Filtering & Macrolanguage Routing
Drops `unmapped_code` (`xxx`, `kro`), `unmapped_country`, and non-living rows (`cop`, `und`, `san`), then evaluates `macrolanguage_policy.json` in order — matching the first `(country, script)` rule and falling back to `default`. Dropped rows (`target: null`) are removed; routed rows update `iso3` and strip the `macrolanguage` flag while keeping `raw_lang_code` for provenance.

| Pattern | Example | Result |
|---|---|---|
| Direct standard | `ara`, `aka`, `nor` | `arb`, `twi`, `nob` |
| Country override | `fas` (`AFG`/`PAK`/`TJK`), `sqi` (`ALB`/`GRC`), `swa` (`COD`) | `prs` (default `pes`), `als` (default `aln`), `swc` (default `swh`) |
| Country + script override | `zho` (`HKG`/`MAC` + `Hant`), `zho` (`IDN`/`THA`/`VNM`/`PHL` + `Hant`), `aze` (`TUR` + `Arab` before `TUR`) | `yue`, dropped (`null`), dropped (`null`) then `azb` (default `azj`) |
| Umbrella drop | `lah`, `que`, `ful`, `man` (`default: null`) | Dropped (individual member rows already exist) |

#### Deduplication
Collapses duplicate `(source_id, country_iso3, iso3)` rows created by multi-script CLDR entries, macrolanguage routing, or SIL code retirements into one record per key.

| Collision Type | Example | Rule |
|---|---|---|
| Joshua Project retired-code merge | `MOZ`: `eko` + retired `nte` → `eko` | Sum `l1`, `total`, and `people_group_count` |
| CLDR official distinct-pct script split | `UZB`: `uz` + `uz_Cyrl` → `uzn`; `AZE`: `az` + `az_Cyrl` → `azj`; `BRN`: `ms` + `ms_Arab` → `zlm` | Sum `population_pct` (capped at `100%`) and `total` (capped at territory population) |
| Other CLDR script pairs & macro-onto-existing collisions | `SRB`: `sr` + `sr_Latn`; `IDN`: `ms` + `ms_Arab`; `IND`: `sd` + `sd_Deva`; `NOR`: `nob` + `nor` → `nob`; `HKG`: `yue` + `zh_Hant` → `yue` | Take max by `total`, preserving any non-null `official_status` |

### Resolved Outputs

| File | Contents |
|---|---|
| `resolved/languages.json` | Living individual ISO 639-3 language spine |
| `resolved/territories.json` | Territory spine with backfilled display names |
| `resolved/observations.json` | Deduplicated per-source `(country, language)` observations on living individual codes |

## Step 3 Architecture

### Inputs

| Source | Role |
|---|---|
| `resolved/languages.json` | Living ISO 639-3 metadata and Glottolog endangerment levels (`aes_level`) |
| `resolved/territories.json` | Canonical territory populations used for rescaling and hard caps |
| `resolved/observations.json` | Deduplicated per-source `(country, language)` observations |
| `reconcile_decisions.json` | Checked-in manual overrides with verified `source` citations |

### Transforms

#### Rescaling, Extinct Guard & Default Merge
Groups observations by `(country_iso3, iso3)`, drops Joshua Project–only extinct rows (`aes_level === 6`, preserving CLDR revived rows such as `GBR:cor`, `IMN:glv`), rescales CLDR totals from `population_pct` against World Bank territory population, and clamps every total to territory population. Standard Arabic (`arb`) is forced L2-only (`l1 = 0`, `l2 = total`); all other pairs default to `total = max(cldr, jp)` and `l1 = jp ?? total`.

#### Conflict Flagging
Unresolved pairs matching any guardrail are queued as pending conflicts (sorted descending by `total`) rather than silently trusted:

| Flag | Rule | Example |
|---|---|---|
| `jp_gt_cldr` | `jp >= 2 × cldr` and `jp - cldr >= 250k` | `IND:urd` (JP `150M` ethnic vs CLDR `72.5M`) |
| `aes_endangered` | `aes=4` with `>= 100k`, or `aes=5` with `>= 50k` | `CHN:mnc` (JP `148k` vs `~20` Manchu speakers) |
| `cldr_high_l2` | `cldr >= 50%`, `jp < 5%`, `pop >= 1M`, `iso3 != arb` | `BDI:fra` (CLDR `59%` vs OIF `9%`) |

#### Decision Overrides
Applies checked-in entries from `reconcile_decisions.json` before emitting records. Validation fails closed: `action: "set"` requires a valid `source: { name, year, url }`.

| Action | Behavior | Example |
|---|---|---|
| `keep_default` | Accepts default merge and clears pending flags | `NLD:eng`, `KEN:swh`, `BIH:srp` |
| `use_cldr` | Uses CLDR total (`l1 = min(jp, total)`) | `BEL:vls`, `ESP:eus`, `SGP:nan` |
| `use_jp` | Uses Joshua Project total as L1 (`l2 = 0`) | `UGA:swh`, `IND:gom`, `IND:knn` |
| `set` | Overrides `l1` and/or `total` (clamped) from a cited source | `PAK:urd`, `TZA:eng`, `JPN:ryu`, `HKG:cmn` |
| `drop` | Removes the pair from output | `PAK:pan`, `SDN:eng`, `ALB:aln`, `TZA:zaj` |

### Reconciled Output

| File | Contents |
|---|---|
| `reconciled/observations.json` | Single canonical `(country, language)` speaker record (`l1`, `l2`, `total`, `sources`, `decision`) |
