import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fastifyPlugin from 'fastify-plugin';

import { resolveRepoRoot } from '../utils';

import type {
  CombinedData, CountryMetadataMap, LanguageMetadataMap, LanguageRelationMap
} from '@atlasl2/shared';


function buildReverseRelationMap(relationMap: LanguageRelationMap): LanguageRelationMap {
  const reverseMap: LanguageRelationMap = {};

  for (const [from, targets] of Object.entries(relationMap)) {
    for (const [to, score] of Object.entries(targets)) {
      if (!reverseMap[to]) {
        reverseMap[to] = {};
      }
      reverseMap[to][from] = score;
    }
  }

  return reverseMap;
}

export default fastifyPlugin(async (instance) => {
  const repoRoot = resolveRepoRoot();
  const [
    countryMetadataRaw, languageMetadataRaw, combinedDataRaw, relationMapRaw
  ] = await Promise.all([
    readFile(path.join(repoRoot, 'data/country_metadata.json'), 'utf8'),
    readFile(path.join(repoRoot, 'data/language_metadata.json'), 'utf8'),
    readFile(path.join(repoRoot, 'data/combined_data.json'), 'utf8'),
    readFile(path.join(repoRoot, 'data/relation_map.json'), 'utf8'),
  ]);

  const countryMetadata: CountryMetadataMap = JSON.parse(countryMetadataRaw);
  const languageMetadata: LanguageMetadataMap = JSON.parse(languageMetadataRaw);
  const combinedData: CombinedData = JSON.parse(combinedDataRaw);
  const relationMap: LanguageRelationMap = JSON.parse(relationMapRaw);
  const reverseRelationMap = buildReverseRelationMap(relationMap);

  instance.decorate('dataStore', Object.freeze({
    countryMetadata,
    languageMetadata,
    combinedData,
    relationMap,
    reverseRelationMap,
  }));
});
