import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';
import type { LayerProps } from 'react-map-gl/maplibre';
import type { ReachResponse } from '@atlasl2/shared';

export const COUNTRIES_SOURCE_ID = 'countries';
export const COUNTRIES_SOURCE_LAYER = 'countries';
export const COUNTRIES_FILL_LAYER_ID = 'countries-fill';

const IS_HIGHLIGHTED: ExpressionSpecification = [
  'any',
  ['boolean', ['feature-state', 'selected'], false],
  ['boolean', ['feature-state', 'hover'], false],
];

export const COUNTRIES_FILL_LAYER: LayerProps = {
  id: COUNTRIES_FILL_LAYER_ID,
  type: 'fill',
  'source-layer': COUNTRIES_SOURCE_LAYER,
  paint: {
    'fill-color': [
      'case',
      ['boolean', ['feature-state', 'hasScore'], false],
      [
        'interpolate',
        ['linear'],
        ['coalesce', ['feature-state', 'score'], 0],
        0, 'rgba(70, 35, 122, 0.84)',
        0.25, 'rgba(131, 49, 141, 0.84)',
        0.5, 'rgba(196, 77, 109, 0.84)',
        0.75, 'rgba(236, 139, 60, 0.84)',
        1, 'rgba(247, 216, 75, 0.84)',
      ],
      ['boolean', ['feature-state', 'selectedFill'], false],
      'rgba(168, 85, 247, 0.59)',
      '#17202B',
    ],
  },
};

export const COUNTRIES_HOVER_LAYER: LayerProps = {
  id: 'countries-hover',
  type: 'fill',
  'source-layer': COUNTRIES_SOURCE_LAYER,
  paint: {
    'fill-color': 'rgba(168, 85, 247, 0.20)',
    'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0],
  },
};

export const COUNTRIES_BORDER_LAYER: LayerProps = {
  id: 'countries-border',
  type: 'line',
  'source-layer': COUNTRIES_SOURCE_LAYER,
  paint: {
    'line-color': [
      'case',
      ['boolean', ['feature-state', 'hasScore'], false], 'rgba(11, 17, 24, 0.45)',
      '#2B3849',
    ],
    'line-width': 0.75,
  },
};

export const COUNTRIES_HIGHLIGHT_BORDER_LAYER: LayerProps = {
  id: 'countries-highlight-border',
  type: 'line',
  'source-layer': COUNTRIES_SOURCE_LAYER,
  paint: {
    'line-color': ['case', IS_HIGHLIGHTED, '#A855F7', 'rgba(0, 0, 0, 0)'],
    'line-width': 1.5,
  },
};

export function syncCountryFeatureStates(
  map: MapLibreMap,
  reach: ReachResponse | null,
  selectedCountries: string[],
  prevStyledIds: Set<string>,
): Set<string> {
  const selectedSet = new Set(selectedCountries);
  const breakdown = reach?.breakdown ?? {};
  const nextStyledIds = new Set<string>([
    ...Object.keys(breakdown),
    ...selectedSet,
  ]);
  const dirtyIds = new Set<string>([...prevStyledIds, ...nextStyledIds]);

  for (const id of dirtyIds) {
    const score = breakdown[id]?.score;
    const isSelected = selectedSet.has(id);
    map.setFeatureState(
      { source: COUNTRIES_SOURCE_ID, sourceLayer: COUNTRIES_SOURCE_LAYER, id },
      {
        hasScore: score !== undefined,
        score: score ?? 0,
        selected: isSelected,
        selectedFill: reach === null && isSelected,
      },
    );
  }

  return nextStyledIds;
}
