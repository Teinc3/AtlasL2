import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { parseNum, readJson } from './spine';
import type {
  AliasesFile, JpAggregation, LanguageLookups, NormalisedLangCode,
  ObservationFlag, ObservationRecord, TerritoryInfoFile, TerritoryLookups,
} from './types';

const SIMPLE_LANG_RE = /^[a-z]{2,3}$/;
const SCRIPT_RE = /^[A-Za-z]{4}$/;

/** Loads single-code CLDR language aliases (e.g. iw -> he), skipping macrolanguage rollups. */
export function loadCLDRLanguageAliases(cldrDir: string): Map<string, string> {
  const raw = readJson<AliasesFile>(path.join(cldrDir, 'aliases.json'));
  const aliases = new Map<string, string>();

  for (const [key, entry] of Object.entries(raw.supplemental.metadata.alias.languageAlias)) {
    if (entry._reason === 'macrolanguage') {
      continue;
    }
    const lowerKey = key.toLowerCase();
    const replacement = entry._replacement?.toLowerCase() ?? '';
    if (SIMPLE_LANG_RE.test(lowerKey) && SIMPLE_LANG_RE.test(replacement)) {
      aliases.set(lowerKey, replacement);
    }
  }

  return aliases;
}

export function normaliseLangCode(
  rawCode: string, cldrAliases: Map<string, string>, lookups: LanguageLookups,
): NormalisedLangCode {
  const parts = rawCode.trim().split(/[_-]/);
  const scriptPart = parts.slice(1).find((part) => SCRIPT_RE.test(part));
  const script = scriptPart ? scriptPart[0].toUpperCase() + scriptPart.slice(1).toLowerCase() : null;

  let code = parts[0].toLowerCase();
  if (!lookups.validIso3.has(code) && !lookups.retiredToIso3.has(code)) {
    code = cldrAliases.get(code) ?? code;
    if (code.length === 2) {
      code = lookups.part1ToIso3.get(code) ?? code;
    }
  }

  const flags: ObservationFlag[] = [];
  const retiredTarget = lookups.retiredToIso3.get(code);
  if (retiredTarget !== undefined) {
    code = retiredTarget;
    flags.push('retired_mapped');
  }
  if (lookups.macrolanguages.has(code)) {
    flags.push('macrolanguage');
  }
  if (!lookups.validIso3.has(code)) {
    flags.push('unmapped_code');
  }

  return { iso3: code, script, flags };
}

/**
 * Builds the sorted, lossless list of per-source (country, language) speaker observations
 * from CLDR territoryInfo and Joshua Project PGIC rows, leaving conflicts unresolved.
 */
export function buildObservations(
  cldrDir: string, jpCsvPath: string,
  territoryLookups: TerritoryLookups, langLookups: LanguageLookups,
): ObservationRecord[] {
  const cldrAliases = loadCLDRLanguageAliases(cldrDir);
  const observations: ObservationRecord[] = [];
  const territoryRaw = readJson<TerritoryInfoFile>(path.join(cldrDir, 'territoryInfo.json'));

  // Walk every CLDR territory entry that maps to a valid ISO3 country with language data.
  for (const [rawAlpha2, info] of Object.entries(territoryRaw.supplemental.territoryInfo)) {
    const alpha2 = rawAlpha2.toUpperCase();
    const countryIso3 = territoryLookups.alpha2ToIso3.get(alpha2);
    if (!countryIso3 || !info.languagePopulation) {
      continue;
    }
    const cldrPop = parseNum(info._population);
    
    // Emit one CLDR literate-speaker observation per non-zero language entry in this territory.
    for (const [rawLang, entry] of Object.entries(info.languagePopulation)) {
      const popPct = parseNum(entry._populationPercent);
      if (popPct === null || popPct <= 0) {
        continue;
      }

      const { iso3, script, flags } = normaliseLangCode(rawLang, cldrAliases, langLookups);
      observations.push({
        iso3,
        country_iso3: countryIso3,
        source_id: 'cldr',
        metric_type: 'literate_functional',
        l1: null,
        l2: null,
        total: cldrPop !== null ? Math.round((cldrPop * popPct) / 100) : null,
        population_pct: popPct,
        official_status: entry._officialStatus ?? null,
        literacy_pct: parseNum(entry._literacyPercent),
        writing_pct: parseNum(entry._writingPercent),
        people_group_count: null,
        script,
        raw_lang_code: rawLang,
        raw_country_code: alpha2,
        flags,
      });
    }
  }

  const jpLines = fs.readFileSync(jpCsvPath, 'utf8').split(/\r?\n/);
  const headerIdx = jpLines.findIndex((line) => line.startsWith('ROG3,'));
  const jpBody = headerIdx > 0 ? jpLines.slice(headerIdx).join('\n') : jpLines.join('\n');
  const rows = parse(jpBody, {
    columns: true,
    bom: true,
    trim: true,
    skip_empty_lines: true,
    relax_column_count: true,
  }) as Record<string, string>[];
  const jpAgg = new Map<string, JpAggregation>();

  // Sum Joshua Project people-group populations per (country, raw language code) bucket.
  for (const row of rows) {
    const rawLang = row.ROL3 ?? '';
    const pop = Number(row.Population);
    if (!rawLang || !Number.isFinite(pop) || pop <= 0) {
      continue;
    }

    const rog3 = (row.ROG3 ?? '').toUpperCase();
    const mapped = territoryLookups.fipsToIso3.get(rog3);
    // Fallback keeps raw ROG3 so unmapped countries surface via flags instead of dropping.
    const countryIso3 = mapped ?? (rog3 || 'UNK');
    const key = `${countryIso3}\0${rog3}\0${rawLang}`;
    const existing = jpAgg.get(key);

    if (existing) {
      existing.total += Math.round(pop);
      existing.count += 1;
    } else {
      jpAgg.set(key, {
        countryIso3,
        rog3,
        rawLang,
        total: Math.round(pop),
        count: 1,
        unmapped: mapped === undefined,
      });
    }
  }

  // Convert each aggregated Joshua Project bucket into a normalised observation record.
  for (const agg of jpAgg.values()) {
    const { iso3, script, flags } = normaliseLangCode(agg.rawLang, cldrAliases, langLookups);
    if (agg.unmapped) {
      flags.push('unmapped_country');
    }

    observations.push({
      iso3,
      country_iso3: agg.countryIso3,
      source_id: 'joshua_project',
      metric_type: 'ethnic_proxy_l1',
      l1: agg.total,
      l2: null,
      total: agg.total,
      population_pct: null,
      official_status: null,
      literacy_pct: null,
      writing_pct: null,
      people_group_count: agg.count,
      script,
      raw_lang_code: agg.rawLang,
      raw_country_code: agg.rog3,
      flags,
    });
  }

  observations.sort(
    (a, b) =>
      a.country_iso3.localeCompare(b.country_iso3) ||
      a.iso3.localeCompare(b.iso3) ||
      a.source_id.localeCompare(b.source_id) ||
      a.raw_lang_code.localeCompare(b.raw_lang_code),
  );

  return observations;
}
