import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOWNLOAD_TARGETS, PATHS } from './config';
import { ensureDownloaded } from '../fetch';
import { buildObservations } from './speakers';
import { buildLanguages, buildTerritories } from './spine';
import type { LanguageRecord, ObservationFlag, ObservationRecord, TerritoryRecord } from './types';

export function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const partPath = `${filePath}.part`;
  fs.writeFileSync(partPath, JSON.stringify(data, null, 2));
  fs.renameSync(partPath, filePath);
}

/** Logs language, territory, observation, overlap, and flag counts for staged outputs */
function printSummary(
  languages: Record<string, LanguageRecord>,
  territories: Record<string, TerritoryRecord>,
  observations: ObservationRecord[],
): void {
  const langList = Object.values(languages);
  const living = langList.filter((l) => l.language_type === 'L').length;
  const macro = langList.filter((l) => l.scope === 'M').length;
  const glotto = langList.filter((l) => l.glottocode !== null).length;
  const aes = langList.filter((l) => l.aes_level !== null).length;
  console.log(`Languages: ${langList.length} total (${living} living, ${macro} macro, ${glotto} Glottolog, ${aes} AES)`);

  const terrList = Object.values(territories);
  const wbPop = terrList.filter((t) => t.population_source === 'world_bank').length;
  const cldrPop = terrList.filter((t) => t.population_source === 'cldr_fallback').length;
  console.log(`Territories: ${terrList.length} total (${wbPop} world_bank, ${cldrPop} cldr_fallback)`);

  const flags: Record<ObservationFlag, number> = { macrolanguage: 0, retired_mapped: 0, unmapped_code: 0, unmapped_country: 0 };
  const pairSources = new Map<string, Set<string>>();
  let cldrCount = 0;
  let jpCount = 0;

  for (const obs of observations) {
    if (obs.source_id === 'cldr') {
      cldrCount += 1;
    } else {
      jpCount += 1;
    }
    for (const flag of obs.flags) {
      flags[flag] += 1;
    }
    const key = `${obs.country_iso3}\0${obs.iso3}`;
    const set = pairSources.get(key) ?? new Set<string>();
    set.add(obs.source_id);
    pairSources.set(key, set);
  }

  const overlap = [...pairSources.values()].filter((s) => s.size > 1).length;
  console.log(`Observations: ${observations.length} total (cldr=${cldrCount}, jp=${jpCount}, overlap=${overlap})`);
  console.log(`Flags: macro=${flags.macrolanguage}, retired=${flags.retired_mapped}, unmapped_code=${flags.unmapped_code}, unmapped_country=${flags.unmapped_country}`);
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  if (args.has('--validate')) {
    const { runSelfCheck } = await import('./validation');
    await runSelfCheck();
    return;
  }

  const refresh = args.has('--refresh');
  for (const target of DOWNLOAD_TARGETS) {
    await ensureDownloaded(target.url, target.destPath, target.label, refresh);
  }
  if (args.has('--fetch-only')) {
    return;
  }

  const { languages, lookups: langLookups } = await buildLanguages(PATHS.silDir, PATHS.glottologDir);
  const { territories, lookups: terrLookups } = buildTerritories(PATHS.wbCsv, PATHS.cldrDir);
  const observations = buildObservations(PATHS.cldrDir, PATHS.jpCsv, terrLookups, langLookups);

  writeJsonAtomic(PATHS.languagesOut, languages);
  writeJsonAtomic(PATHS.territoriesOut, territories);
  writeJsonAtomic(PATHS.observationsOut, observations);
  printSummary(languages, territories, observations);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
