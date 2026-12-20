import { CommunicativeMode } from '@atlasl2/shared';
import { normaliseProbability, normalizePrevalence } from '../utils';

import type { ReachRequest } from '@atlasl2/shared';
import type { AppData } from '../types';


export function calculateIndependentReach(probabilities: number[]): number {
  const unreachable = probabilities.reduce((acc, p) => {
    return acc * (1 - normaliseProbability(p));
  }, 1);

  return 1 - unreachable;
}

export function buildCountryReach(
  dataStore: AppData,
  countryCode: string,
  languages: ReachRequest['languages'],
  mode: CommunicativeMode
): number {
  const country = dataStore.countryMetadata[countryCode];
  if (!country) {
    return 0;
  }

  const countryLangMap = dataStore.combinedData.countries[countryCode] ?? {};
  const probabilities = Object.entries(countryLangMap).map(([languageCode, speakers]) => {
    // For each language in the country
    // First check if the language itself is selected
    if (languages.includes(languageCode)) {
      return normalizePrevalence(speakers, country.population);
    }
    
    if (mode !== CommunicativeMode.None) {
      let maxLangRelation = 0;
      for (const selectedLang of languages) {
        const upstream = dataStore.relationMap[languageCode]?.[selectedLang] ?? 0;
        const downstream = dataStore.relationMap[selectedLang]?.[languageCode] ?? 0;
        const score =
          mode === CommunicativeMode.Broadcast ? upstream
          : mode === CommunicativeMode.Reception ? downstream
          : Math.min(upstream, downstream);
        if (score > maxLangRelation) {
          maxLangRelation = score;
        }
      }
      if (maxLangRelation > 0) {
        return normalizePrevalence(speakers, country.population, maxLangRelation);
      }
    }

    // No relation, return 0
    return 0;
  });

  return calculateIndependentReach(probabilities);
}
