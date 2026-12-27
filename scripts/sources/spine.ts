import fs from 'node:fs';
import path from 'node:path';
import { parse as parseStream } from 'csv-parse';
import { parse as parseSync } from 'csv-parse/sync';
import { ALPHA2_TO_ALPHA3_OVERRIDES, FIPS_TO_ISO3_OVERRIDES } from './config';
import type {
  CodeMappingsFile, LanguageLookups, LanguageRecord,
  TerritoryInfoFile, TerritoryLookups, TerritoryRecord,
} from './types';

export function parseNum(value: string | undefined): number | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === '..') {
    return null;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

function readTable(filePath: string, tsv = false): Record<string, string>[] {
  return parseSync(fs.readFileSync(filePath, 'utf8'), {
    delimiter: tsv ? '\t' : ',',
    columns: true,
    bom: true,
    relax_quotes: tsv,
    skip_empty_lines: true,
  }) as Record<string, string>[];
}

export async function buildLanguages(
  silDir: string,
  glottologDir: string,
): Promise<{ languages: Record<string, LanguageRecord>; lookups: LanguageLookups }> {
  const languages: Record<string, LanguageRecord> = {};
  const validIso3 = new Set<string>();
  const part1ToIso3 = new Map<string, string>();
  const retiredToIso3 = new Map<string, string>();
  const macrolanguages = new Set<string>();

  for (const row of readTable(path.join(silDir, 'iso-639-3.tab'), true)) {
    const iso3 = row.Id.trim().toLowerCase();
    const part1 = row.Part1.trim().toLowerCase() || null;
    const scope = row.Scope.trim();

    languages[iso3] = {
      iso3,
      part1,
      ref_name: row.Ref_Name.trim(),
      scope,
      language_type: row.Language_Type.trim(),
      macrolanguage_id: null,
      member_ids: [],
      glottocode: null,
      family_id: null,
      family_name: null,
      macroarea: null,
      latitude: null,
      longitude: null,
      glottolog_countries: [],
      aes_level: null,
      aes_status: null,
    };

    validIso3.add(iso3);
    if (part1) {
      part1ToIso3.set(part1, iso3);
    }
    if (scope === 'M') {
      macrolanguages.add(iso3);
    }
  }

  // Link active SIL individual languages to their parent macrolanguage (skipping retired members)
  for (const row of readTable(path.join(silDir, 'iso-639-3-macrolanguages.tab'), true)) {
    const macroId = row.M_Id.trim().toLowerCase();
    const memberId = row.I_Id.trim().toLowerCase();
    if (languages[memberId] && languages[macroId]) {
      languages[memberId].macrolanguage_id = macroId;
      languages[macroId].member_ids.push(memberId);
    }
  }

  for (const lang of Object.values(languages)) {
    if (lang.member_ids.length > 1) {
      lang.member_ids.sort();
    }
  }

  // Index unambiguous 1-to-1 SIL retired code replacements (skips multi-way splits).
  for (const row of readTable(path.join(silDir, 'iso-639-3_Retirements.tab'), true)) {
    const changeTo = row.Change_To.trim().toLowerCase();
    if (changeTo.length === 3 && validIso3.has(changeTo)) {
      retiredToIso3.set(row.Id.trim().toLowerCase(), changeTo);
    }
  }

  const codeNames = new Map(readTable(path.join(glottologDir, 'codes.csv')).map((r) => [r.ID, r.Name]));
  const aesByLang = new Map<string, { level: number | null; status: string | null }>();
  const valuesParser = fs.createReadStream(
    path.join(glottologDir, 'values.csv')
  ).pipe(parseStream({ columns: true, bom: true, skip_empty_lines: true }));

  // Stream Glottolog values.csv and retain only AES endangerment scores per Glottocode.
  for await (const raw of valuesParser) {
    const row = raw as Record<string, string>;
    if (row.Parameter_ID === 'aes') {
      aesByLang.set(row.Language_ID, {
        level: parseNum(row.Value),
        status: codeNames.get(row.Code_ID) || null,
      });
    }
  }

  const nameByGlottocode = new Map<string, string>();
  const glottoByIso3 = new Map<string, Record<string, string>>();
  // Index Glottolog names and pick one row per ISO 639-3 code, preferring Level='language'.
  for (const row of readTable(path.join(glottologDir, 'languages.csv'))) {
    nameByGlottocode.set(row.ID, row.Name);
    const iso3 = row.ISO639P3code.trim().toLowerCase();
    if (!iso3 || !languages[iso3]) {
      continue;
    }
    const existing = glottoByIso3.get(iso3);
    if (!existing || (existing.Level !== 'language' && row.Level === 'language')) {
      glottoByIso3.set(iso3, row);
    }
  }

  // Attach Glottolog taxonomy, coordinates, countries, and AES status onto SIL language records.
  for (const [iso3, row] of glottoByIso3) {
    const lang = languages[iso3];
    const familyId = row.Family_ID.trim() || null;
    const aes = aesByLang.get(row.ID);
    lang.glottocode = row.ID.trim() || null;
    lang.family_id = familyId;
    lang.family_name = familyId ? (nameByGlottocode.get(familyId) ?? null) : null;
    lang.macroarea = row.Macroarea.trim() || null;
    lang.latitude = parseNum(row.Latitude);
    lang.longitude = parseNum(row.Longitude);
    lang.glottolog_countries = row.Countries
      ? row.Countries.split(';').map((c) => c.trim()).filter(Boolean)
      : [];
    lang.aes_level = aes?.level ?? null;
    lang.aes_status = aes?.status ?? null;
  }

  return {
    languages,
    lookups: { validIso3, part1ToIso3, retiredToIso3, macrolanguages },
  };
}

/**
 * Merges World Bank indicators with CLDR territoryInfo fallbacks into a unified ISO3 territory
 * table, and returns alpha-2 / FIPS-10 lookup maps for downstream observation normalisation.
 */
export function buildTerritories(
  wbCsvPath: string,
  cldrDir: string,
): { territories: Record<string, TerritoryRecord>; lookups: TerritoryLookups } {
  const codeMappings = readJson<CodeMappingsFile>(path.join(cldrDir, 'codeMappings.json'));
  const alpha2ToIso3 = new Map<string, string>();
  const fipsToIso3 = new Map<string, string>();
  const iso3ToAlpha2 = new Map<string, string>();
  const explicitFips: Array<[string, string]> = [];

  // Build alpha-2 -> ISO3 and base FIPS-10 -> ISO3 maps from CLDR codeMappings (explicit _fips10 deferred).
  for (const [rawAlpha2, entry] of Object.entries(codeMappings.supplemental.codeMappings)) {
    const alpha2 = rawAlpha2.toUpperCase();
    const iso3 = (ALPHA2_TO_ALPHA3_OVERRIDES[alpha2] ?? entry._alpha3)?.toUpperCase();
    if (!iso3) {
      continue;
    }

    alpha2ToIso3.set(alpha2, iso3);
    if (!iso3ToAlpha2.has(iso3)) {
      iso3ToAlpha2.set(iso3, alpha2);
    }
    if (entry._fips10) {
      explicitFips.push([entry._fips10.toUpperCase(), iso3]);
    } else if (alpha2.length === 2) {
      fipsToIso3.set(alpha2, iso3);
    }
  }

  for (const [fips, iso3] of [...explicitFips, ...Object.entries(FIPS_TO_ISO3_OVERRIDES)]) {
    fipsToIso3.set(fips, iso3);
  }

  const validTerritories = new Set<string>(alpha2ToIso3.values());
  const territoryInfo = readJson<TerritoryInfoFile>(path.join(cldrDir, 'territoryInfo.json'));
  const cldrByIso3 = new Map<string, { alpha2: string; population: number | null; gdp: number | null; literacy: number | null }>();

  // Extract CLDR fallback population, GDP, and literacy for each valid ISO3 territory.
  for (const [rawAlpha2, info] of Object.entries(territoryInfo.supplemental.territoryInfo)) {
    const alpha2 = rawAlpha2.toUpperCase();
    const iso3 = alpha2ToIso3.get(alpha2);
    if (!iso3) {
      continue;
    }
    const rawPop = parseNum(info._population);
    cldrByIso3.set(iso3, {
      alpha2,
      population: rawPop !== null ? Math.round(rawPop) : null,
      gdp: parseNum(info._gdp),
      literacy: parseNum(info._literacyPercent),
    });
  }

  const wbByIso3 = new Map<string, Record<string, string>>();
  for (const row of readTable(wbCsvPath)) {
    const iso3 = row['Country Code'].trim().toUpperCase();
    if (validTerritories.has(iso3)) {
      wbByIso3.set(iso3, row);
    }
  }

  const allIso3 = [...new Set([...cldrByIso3.keys(), ...wbByIso3.keys()])].sort((a, b) => a.localeCompare(b));
  const territories: Record<string, TerritoryRecord> = {};
  for (const iso3 of allIso3) {
    const cldr = cldrByIso3.get(iso3);
    const wb = wbByIso3.get(iso3);
    const wbNum = (col: string): number | null => parseNum(wb?.[col]);
    const wbPopulation = wbNum('Population, total [SP.POP.TOTL]');
    const cldrPopulation = cldr?.population ?? null;

    territories[iso3] = {
      iso3,
      alpha2: cldr?.alpha2 ?? iso3ToAlpha2.get(iso3) ?? '',
      name: wb?.['Country Name'].trim() || null,
      population: wbPopulation ?? cldrPopulation,
      population_source: wbPopulation !== null ? 'world_bank' : cldrPopulation !== null ? 'cldr_fallback' : null,
      wb_population: wbPopulation,
      cldr_population: cldrPopulation,
      wb_gdp_nominal: wbNum('GDP (current US$) [NY.GDP.MKTP.CD]'),
      wb_gdp_ppp: wbNum('GDP, PPP (current international $) [NY.GDP.MKTP.PP.CD]'),
      wb_gdp_per_capita_nominal: wbNum('GDP per capita (current US$) [NY.GDP.PCAP.CD]'),
      wb_gdp_per_capita_ppp: wbNum('GDP per capita, PPP (current international $) [NY.GDP.PCAP.PP.CD]'),
      cldr_gdp_ppp: cldr?.gdp ?? null,
      cldr_literacy_pct: cldr?.literacy ?? null,
    };
  }

  return {
    territories,
    lookups: { alpha2ToIso3, fipsToIso3, validTerritories },
  };
}
