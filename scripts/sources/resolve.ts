import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countries, type ICountry } from 'countries-list';
import { PATHS } from './config';
import { writeJsonAtomic } from './index';
import { readJson } from './spine';
import type {
  LanguageRecord,
  MacrolanguageEntry,
  MacrolanguagePolicy,
  ObservationRecord,
  TerritoryRecord,
} from './types';

const countryNames = countries as Record<string, ICountry | undefined>;

/** Every living macrolanguage in observations has valid living member targets */
export function validatePolicy(
  policy: MacrolanguagePolicy,
  languages: Record<string, LanguageRecord>,
  observations: ObservationRecord[],
): void {
  const missing = new Set<string>();
  for (const obs of observations) {
    const lang = languages[obs.iso3];
    if (lang?.scope === 'M' && lang.language_type === 'L' && !(obs.iso3 in policy)) {
      missing.add(obs.iso3);
    }
  }
  if (missing.size > 0) {
    throw new Error(`Missing macrolanguage policy entries: ${[...missing].sort().join(', ')}`);
  }

  for (const [macro, entry] of Object.entries(policy)) {
    const members = new Set(languages[macro]?.member_ids ?? []);
    const targets = [entry.default, ...(entry.rules ?? []).map((r) => r.target)];
    for (const target of targets) {
      if (target === null) {
        continue;
      }
      const lang = languages[target];
      if (!lang || lang.scope !== 'I' || lang.language_type !== 'L' || !members.has(target)) {
        throw new Error(`Invalid macrolanguage target '${target}' for '${macro}'`);
      }
    }
  }
}

/** Retains only living individual ISO 639-3 languages (drops macrolanguages and non-living codes) */
export function resolveLanguages(
  languages: Record<string, LanguageRecord>,
): Record<string, LanguageRecord> {
  const out: Record<string, LanguageRecord> = {};
  for (const [iso3, lang] of Object.entries(languages)) {
    if (lang.scope === 'I' && lang.language_type === 'L') {
      out[iso3] = lang;
    }
  }
  return out;
}

export function resolveTerritories(
  territories: Record<string, TerritoryRecord>,
): Record<string, TerritoryRecord> {
  const out: Record<string, TerritoryRecord> = {};
  for (const [iso3, terr] of Object.entries(territories)) {
    const name = terr.name ?? countryNames[terr.alpha2]?.name ?? (terr.alpha2 === 'CP' ? 'Clipperton Island' : null);
    out[iso3] = { ...terr, name };
  }
  return out;
}

/** Matches the first country/script rule in policy order, falling back to entry.default */
function routeMacrolanguage(entry: MacrolanguageEntry, obs: ObservationRecord): string | null {
  for (const rule of entry.rules ?? []) {
    if (rule.country !== undefined && rule.country !== obs.country_iso3) {
      continue;
    }
    if (rule.script !== undefined && rule.script !== obs.script) {
      continue;
    }
    return rule.target;
  }
  return entry.default;
}

/** Collapses duplicate (source, country, iso3) rows after routing
 * - JP retired-code merges (e.g. MOZ eko+nte): sums L1, total, and people_group_count
 * - CLDR official distinct-pct script splits (i.e UZB uz+uz_Cyrl): sums %/total capped at 100% / pop
 * - Other CLDR script pairs & macro-onto-existing collisions (e.g. NOR nob+nor): takes max, keep official_status
 */
function mergeGroup(
  rows: { obs: ObservationRecord; origIso3: string }[],
  territories: Record<string, TerritoryRecord>,
): ObservationRecord {
  if (rows.length === 1) {
    return rows[0].obs;
  }

  const first = rows[0].obs;
  if (first.source_id === 'joshua_project') {
    const l1 = rows.reduce((sum, r) => sum + (r.obs.l1 ?? 0), 0);
    const total = rows.reduce((sum, r) => sum + (r.obs.total ?? 0), 0);
    const peopleGroupCount = rows.reduce((sum, r) => sum + (r.obs.people_group_count ?? 0), 0);
    const allRetired = rows.every((r) => r.obs.flags.includes('retired_mapped'));
    return {
      ...first,
      l1,
      total,
      people_group_count: peopleGroupCount,
      flags: allRetired ? ['retired_mapped'] : [],
    };
  }

  let winner = first;
  for (const row of rows) {
    if ((row.obs.total ?? 0) > (winner.total ?? 0)) {
      winner = row.obs;
    }
  }

  const sameStem = rows.every((r) => r.origIso3 === rows[0].origIso3);
  const allOfficial = rows.every((r) => r.obs.official_status === 'official');
  const distinctPct = new Set(rows.map((r) => r.obs.population_pct)).size === rows.length;
  if (sameStem && allOfficial && distinctPct) {
    const pctSum = rows.reduce((sum, r) => sum + (r.obs.population_pct ?? 0), 0);
    const totalSum = rows.reduce((sum, r) => sum + (r.obs.total ?? 0), 0);
    const popCap = territories[winner.country_iso3]?.population ?? null;
    return {
      ...winner,
      population_pct: Math.min(100, Math.round(pctSum * 100) / 100),
      total: popCap === null ? totalSum : Math.min(popCap, totalSum),
    };
  }

  const officialStatus = winner.official_status
    ?? rows.find((r) => r.obs.official_status !== null)?.obs.official_status
    ?? null;
  return { ...winner, official_status: officialStatus };
}

export function resolveObservations(
  observations: ObservationRecord[],
  languages: Record<string, LanguageRecord>,
  territories: Record<string, TerritoryRecord>,
  policy: MacrolanguagePolicy,
): ObservationRecord[] {
  const groups = new Map<string, { obs: ObservationRecord; origIso3: string }[]>();

  for (const obs of observations) {
    if (obs.flags.includes('unmapped_code') || obs.flags.includes('unmapped_country')) {
      continue;
    }
    const lang = languages[obs.iso3];
    if (!lang || lang.language_type !== 'L') {
      continue;
    }

    const origIso3 = obs.iso3;
    let routed = obs;
    if (obs.flags.includes('macrolanguage')) {
      const target = routeMacrolanguage(policy[obs.iso3], obs);
      if (target === null) {
        continue;
      }
      routed = {
        ...obs,
        iso3: target,
        flags: obs.flags.filter((flag) => flag !== 'macrolanguage'),
      };
    }

    const key = `${routed.source_id}\0${routed.country_iso3}\0${routed.iso3}`;
    const list = groups.get(key) ?? [];
    list.push({ obs: routed, origIso3 });
    groups.set(key, list);
  }

  return [...groups.values()].map((rows) => mergeGroup(rows, territories));
}

function main(): void {
  const languages = readJson<Record<string, LanguageRecord>>(PATHS.languagesOut);
  const territories = readJson<Record<string, TerritoryRecord>>(PATHS.territoriesOut);
  const observations = readJson<ObservationRecord[]>(PATHS.observationsOut);
  const policy = readJson<MacrolanguagePolicy>(PATHS.macrolanguagePolicy);

  validatePolicy(policy, languages, observations);

  const resolvedLanguages = resolveLanguages(languages);
  const resolvedTerritories = resolveTerritories(territories);
  const resolvedObservations = resolveObservations(observations, languages, resolvedTerritories, policy);

  writeJsonAtomic(PATHS.resolvedLanguagesOut, resolvedLanguages);
  writeJsonAtomic(PATHS.resolvedTerritoriesOut, resolvedTerritories);
  writeJsonAtomic(PATHS.resolvedObservationsOut, resolvedObservations);

  const namedCount = Object.values(resolvedTerritories).filter((t) => t.name !== null).length;
  const cldrCount = resolvedObservations.filter((o) => o.source_id === 'cldr').length;
  const jpCount = resolvedObservations.length - cldrCount;
  const pairSources = new Map<string, Set<string>>();
  for (const obs of resolvedObservations) {
    const key = `${obs.country_iso3}\0${obs.iso3}`;
    const set = pairSources.get(key) ?? new Set<string>();
    set.add(obs.source_id);
    pairSources.set(key, set);
  }
  const overlap = [...pairSources.values()].filter((s) => s.size > 1).length;

  console.log(`Languages: ${Object.keys(languages).length} -> ${Object.keys(resolvedLanguages).length}`);
  console.log(`Territories: ${Object.keys(resolvedTerritories).length} (${namedCount} named)`);
  console.log(`Observations: ${observations.length} -> ${resolvedObservations.length} (cldr=${cldrCount}, jp=${jpCount}, overlap=${overlap})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
