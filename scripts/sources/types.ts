export interface LanguageRecord {
  iso3: string;
  part1: string | null;
  ref_name: string;
  scope: string;
  language_type: string;
  macrolanguage_id: string | null;
  member_ids: string[];
  glottocode: string | null;
  family_id: string | null;
  family_name: string | null;
  macroarea: string | null;
  latitude: number | null;
  longitude: number | null;
  glottolog_countries: string[];
  aes_level: number | null;
  aes_status: string | null;
}

export interface LanguageLookups {
  validIso3: Set<string>;
  part1ToIso3: Map<string, string>;
  retiredToIso3: Map<string, string>;
  macrolanguages: Set<string>;
}

export interface TerritoryRecord {
  iso3: string;
  alpha2: string;
  name: string | null;
  population: number | null;
  population_source: 'world_bank' | 'cldr_fallback' | null;
  wb_population: number | null;
  cldr_population: number | null;
  wb_gdp_nominal: number | null;
  wb_gdp_ppp: number | null;
  wb_gdp_per_capita_nominal: number | null;
  wb_gdp_per_capita_ppp: number | null;
  cldr_gdp_ppp: number | null;
  cldr_literacy_pct: number | null;
}

export interface TerritoryLookups {
  alpha2ToIso3: Map<string, string>;
  fipsToIso3: Map<string, string>;
  validTerritories: Set<string>;
}

export type ObservationFlag =
  | 'macrolanguage'
  | 'retired_mapped'
  | 'unmapped_code'
  | 'unmapped_country';

export interface ObservationRecord {
  iso3: string;
  country_iso3: string;
  source_id: 'cldr' | 'joshua_project';
  metric_type: 'literate_functional' | 'ethnic_proxy_l1';
  l1: number | null;
  l2: number | null;
  total: number | null;
  population_pct: number | null;
  official_status: string | null;
  literacy_pct: number | null;
  writing_pct: number | null;
  people_group_count: number | null;
  script: string | null;
  raw_lang_code: string;
  raw_country_code: string;
  flags: ObservationFlag[];
}

export interface SourceDownloadTarget {
  url: string;
  destPath: string;
  label: string;
}

export interface CodeMappingsFile {
  supplemental: {
    codeMappings: Record<string, { _alpha3?: string; _fips10?: string }>;
  };
}

export interface TerritoryInfoFile {
  supplemental: {
    territoryInfo: Record<
      string,
      {
        _population?: string;
        _gdp?: string;
        _literacyPercent?: string;
        languagePopulation?: Record<
          string,
          {
            _populationPercent?: string;
            _officialStatus?: string;
            _literacyPercent?: string;
            _writingPercent?: string;
          }
        >;
      }
    >;
  };
}

export interface AliasesFile {
  supplemental: {
    metadata: {
      alias: {
        languageAlias: Record<string, { _replacement?: string; _reason?: string }>;
      };
    };
  };
}

export interface NormalisedLangCode {
  iso3: string;
  script: string | null;
  flags: ObservationFlag[];
}

export interface JpAggregation {
  countryIso3: string;
  rog3: string;
  rawLang: string;
  total: number;
  count: number;
  unmapped: boolean;
}

export interface MacrolanguageRule {
  country?: string;
  script?: string;
  target: string | null;
}

export interface MacrolanguageEntry {
  default: string | null;
  rules?: MacrolanguageRule[];
}

export type MacrolanguagePolicy = Record<string, MacrolanguageEntry>;

export type ReconcileAction = 'keep_default' | 'use_cldr' | 'use_jp' | 'set' | 'drop';

export type ConflictReason = 'jp_gt_cldr' | 'aes_endangered' | 'cldr_high_l2';

export interface DecisionSource {
  name: string;
  year: number;
  url: string;
}

export interface ReconcileDecision {
  action: ReconcileAction;
  l1?: number;
  total?: number;
  source?: DecisionSource;
  note?: string;
}

export type ReconcileDecisions = Record<string, ReconcileDecision>;

export interface ReconciledRecord {
  iso3: string;
  country_iso3: string;
  l1: number;
  l2: number;
  total: number;
  official_status: string | null;
  sources: ('cldr' | 'joshua_project')[];
  decision: ReconcileAction | null;
}

export interface PendingConflict {
  key: string;
  country_iso3: string;
  iso3: string;
  reasons: ConflictReason[];
  cldrTotal: number | null;
  jpTotal: number | null;
  defaultL1: number;
  defaultTotal: number;
}

export interface ReconcileResult {
  records: ReconciledRecord[];
  pending: PendingConflict[];
  droppedAes6: number;
  droppedByDecision: number;
}
