import type { Feature, Geometry } from 'geojson';
import type { CountryMetadataMap, ReachResponse } from '@atlasl2/shared';
import type CountryFeatureProperties from "../types/geojson.types";


function getPopulationHeight(population: number): number {
  const T1_CAP = 10_000_000;
  const T2_CAP = 100_000_000;
  const T1_MAX_HEIGHT = 10_000;
  const T2_MAX_HEIGHT = 50_000;
  const TIER_3_POW_FACTOR = 0.6;
  const TIER_3_NORM_FACTOR = 5;
  const TOTAL_HEIGHT_NORM_FACTOR = 3;

  if (population <= 0) {
    return 0;
  }

  let elevationValue: number;

  if (population <= T1_CAP) {
    elevationValue = (population / T1_CAP) * T1_MAX_HEIGHT;
  } else if (population <= T2_CAP) {
    const tier2Range = T2_CAP - T1_CAP;
    const tier2HeightRange = T2_MAX_HEIGHT - T1_MAX_HEIGHT;
    const excessPop = population - T1_CAP;
    elevationValue = T1_MAX_HEIGHT + (excessPop * tier2HeightRange) / tier2Range;
  } else {
    const excessPop = population - T2_CAP;
    elevationValue = T2_MAX_HEIGHT + Math.pow(excessPop, TIER_3_POW_FACTOR) / TIER_3_NORM_FACTOR;
  }

  return elevationValue * TOTAL_HEIGHT_NORM_FACTOR;
}


const STOPS: [number, number, number][] = [
  [70, 35, 122], [131, 49, 141], [196, 77, 109], [236, 139, 60], [247, 216, 75],
];

function interpolateColor(value: number) {
  const s = Math.max(0, Math.min(1, value)) * (STOPS.length - 1);
  const i = Math.min(Math.floor(s), STOPS.length - 2), t = s - i;
  return [0, 1, 2].map(
    (k) => Math.round(STOPS[i][k] + (STOPS[i + 1][k] - STOPS[i][k]) * t)
  ).concat(215) as [number, number, number, number];
}


export function getCommunicabilityColor(
  feature: Feature<Geometry, CountryFeatureProperties>,
  reach: ReachResponse | null,
  selectedCountries: string[] = []
): [number, number, number, number] {
  const countryID = feature.properties?.ADM0_A3;
  const communicabilityIndex = countryID ? reach?.breakdown[countryID]?.score : undefined;

  if (communicabilityIndex === undefined) {
    return countryID && reach === null && selectedCountries.includes(countryID)
      ? [168, 85, 247, 150]
      : [0, 0, 0, 0];
  }

  return interpolateColor(communicabilityIndex);
}

export function getElevation(
  feature: Feature<Geometry, CountryFeatureProperties>,
  countryMetadata: CountryMetadataMap,
  reach: ReachResponse | null,
  selectedCountries: string[] = []
): number {
  const countryID = feature.properties?.ADM0_A3;
  const population = countryID ? countryMetadata[countryID]?.population ?? 0 : 0;
  const communicabilityIndex = countryID ? reach?.breakdown[countryID]?.score : undefined;

  if (communicabilityIndex === undefined) {
    return countryID && reach === null && selectedCountries.includes(countryID)
      ? getPopulationHeight(population)
      : 0;
  }

  return getPopulationHeight(population * communicabilityIndex);
}
