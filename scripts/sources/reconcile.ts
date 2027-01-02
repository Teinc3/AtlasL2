import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATHS } from './config';
import { writeJsonAtomic } from './index';
import { readJson } from './spine';
import type {
  LanguageRecord, TerritoryRecord, ObservationRecord,
  ConflictReason, PendingConflict, ReconciledRecord,
  ReconcileDecision, ReconcileDecisions, ReconcileResult,
} from './types';

function clamp(value: number, cap: number): number {
  return Math.max(0, Math.min(cap, value));
}

function validateDecisionSource(key: string, decision: ReconcileDecision): void {
  if (decision.action === 'set' && !decision.source) {
    throw new Error(`${key}: action 'set' requires source`);
  }
  if (!decision.source) {
    return;
  }

  const { name, year, url } = decision.source;
  if (!name.trim()) {
    throw new Error(`${key}: source name must be non-empty`);
  }
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    throw new Error(`${key}: source year must be an integer between 1900 and 2100`);
  }
  if (!/^https?:\/\//.test(url)) {
    throw new Error(`${key}: source url must start with http:// or https://`);
  }
}

/**
 * Reconciles per-source observations into one canonical (country, iso3) record:
 * - Rescales CLDR totals to World Bank territory population and clamps all totals <= pop.
 * - Auto-drops JP-only Glottolog aes=6 rows (preserving CLDR living/revived rows).
 * - Enforces Standard Arabic (arb) as L2-only (l1=0, l2=total) and uses max(cldr, jp) otherwise.
 */
export function reconcileObservations(
  observations: ObservationRecord[], languages: Record<string, LanguageRecord>,
  territories: Record<string, TerritoryRecord>, decisions: ReconcileDecisions,
): ReconcileResult {
  const pairs = new Map<
    string,
    { country_iso3: string; iso3: string; cldr?: ObservationRecord; jp?: ObservationRecord }
  >();

  for (const obs of observations) {
    const key = `${obs.country_iso3}:${obs.iso3}`;
    const pair = pairs.get(key) ?? { country_iso3: obs.country_iso3, iso3: obs.iso3 };
    if (obs.source_id === 'cldr') {
      pair.cldr = obs;
    } else {
      pair.jp = obs;
    }
    pairs.set(key, pair);
  }

  const records: ReconciledRecord[] = [];
  const pending: PendingConflict[] = [];
  let droppedAes6 = 0;
  let droppedByDecision = 0;

  for (const [key, pair] of pairs.entries()) {
    const { country_iso3, iso3, cldr, jp } = pair;
    const lang = languages[iso3];
    const pop = territories[country_iso3].population ?? 0;
    const decision = decisions[key];

    if (!cldr && lang.aes_level === 6 && !decision) {
      droppedAes6 += 1;
      continue;
    }

    const cldrTotal = cldr
      ? clamp(Math.round(pop * ((cldr.population_pct ?? 0) / 100)), pop)
      : null;
    const jpTotal = jp ? clamp(jp.total ?? 0, pop) : null;

    const defaultTotal = Math.max(cldrTotal ?? 0, jpTotal ?? 0);
    const defaultL1 = iso3 === 'arb' ? 0 : (jpTotal ?? defaultTotal);

    const reasons: ConflictReason[] = [];
    if (!decision) {
      if (
        cldrTotal !== null && jpTotal !== null
        && jpTotal >= cldrTotal * 2 && jpTotal - cldrTotal >= 250_000
      ) {
        reasons.push('jp_gt_cldr');
      }
      if (
        (lang.aes_level === 4 && defaultTotal >= 100_000)
        || (lang.aes_level === 5 && defaultTotal >= 50_000)
      ) {
        reasons.push('aes_endangered');
      }
      if (
        cldrTotal !== null && iso3 !== 'arb' && pop >= 1_000_000
        && cldrTotal / pop >= 0.5 && (jpTotal ?? 0) / pop < 0.05
      ) {
        reasons.push('cldr_high_l2');
      }
    }

    let total = defaultTotal;
    let l1 = defaultL1;
    if (decision) {
      validateDecisionSource(key, decision);
      if (decision.action === 'drop') {
        droppedByDecision += 1;
        continue;
      }
      if (decision.action === 'use_cldr') {
        total = cldrTotal ?? defaultTotal;
        l1 = iso3 === 'arb' ? 0 : Math.min(jpTotal ?? total, total);
      } else if (decision.action === 'use_jp') {
        total = jpTotal ?? defaultTotal;
        l1 = total;
      } else if (decision.action === 'set') {
        total = clamp(decision.total ?? defaultTotal, pop);
        l1 = clamp(decision.l1 ?? defaultL1, total);
      }
    } else if (reasons.length > 0) {
      pending.push({
        key, country_iso3, iso3, reasons,
        cldrTotal, jpTotal, defaultL1, defaultTotal,
      });
    }

    const sources: ('cldr' | 'joshua_project')[] = [];
    if (cldr) {
      sources.push('cldr');
    }
    if (jp) {
      sources.push('joshua_project');
    }

    records.push({
      iso3, country_iso3, l1, l2: total - l1, total,
      official_status: cldr?.official_status ?? null,
      sources, decision: decision?.action ?? null,
    });
  }

  pending.sort((a, b) => {
    if (b.defaultTotal !== a.defaultTotal) {
      return b.defaultTotal - a.defaultTotal;
    }
    return a.key.localeCompare(b.key);
  });

  return { records, pending, droppedAes6, droppedByDecision };
}

function main(): void {
  const languages = readJson<Record<string, LanguageRecord>>(PATHS.resolvedLanguagesOut);
  const territories = readJson<Record<string, TerritoryRecord>>(PATHS.resolvedTerritoriesOut);
  const observations = readJson<ObservationRecord[]>(PATHS.resolvedObservationsOut);
  const decisions = readJson<ReconcileDecisions>(PATHS.reconcileDecisions);

  const result = reconcileObservations(observations, languages, territories, decisions);
  writeJsonAtomic(PATHS.reconciledObservationsOut, result.records);

  const buckets: Record<ConflictReason, number> = { jp_gt_cldr: 0, aes_endangered: 0, cldr_high_l2: 0 };
  for (const item of result.pending) {
    for (const reason of item.reasons) {
      buckets[reason] += 1;
    }
  }

  const overridden = result.records.filter((r) => r.decision !== null).length;
  const pairCount = result.records.length + result.droppedAes6 + result.droppedByDecision;
  const counts = `dropped_aes6=${result.droppedAes6}, dropped_decision=${result.droppedByDecision}, overridden=${overridden}`;
  const queue = `jp_gt_cldr=${buckets.jp_gt_cldr}, aes_endangered=${buckets.aes_endangered}, cldr_high_l2=${buckets.cldr_high_l2}`;
  console.log(`Reconciled: ${pairCount} pairs -> ${result.records.length} records (${counts})`);
  console.log(`Pending triage: ${result.pending.length} (${queue})`);
  for (const item of result.pending) {
    console.log(`  ${item.key} [${item.reasons.join(', ')}]`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
