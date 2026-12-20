import fs from 'node:fs';
import readline from 'node:readline';
import {
  ISLAND_X_REMAP, LAND_X_REMAP, SKIP_CODES,
} from './config';
import type {
  CountryBounds, CountryFeatureProps, GeoJsonGeometry, NormalizedCountryFeature, PolygonCoords, RawFeature,
} from './types';

function normalizeLng(lng: number): number {
  if (lng >= -180 && lng <= 180) return lng;
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100 || 0;
}

export function cleanCode(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

export function getRawIso3(properties: Record<string, unknown> | null | undefined): string {
  return cleanCode(properties?.iso_3);
}

export function extractIso3(properties: Record<string, unknown> | null | undefined): string {
  const iso3 = getRawIso3(properties);
  if (!/^[A-Z]{3}$/.test(iso3)) return '';
  if (SKIP_CODES.has(iso3)) return '';
  if (iso3 in LAND_X_REMAP) return LAND_X_REMAP[iso3];
  if (iso3 in ISLAND_X_REMAP) return ISLAND_X_REMAP[iso3];
  if (/^X[A-Z]{2}$/.test(iso3)) return '';
  return iso3;
}

export function computeBounds(polygons: PolygonCoords[]): CountryBounds | null {
  const lngs: number[] = [];
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (const point of ring) {
        const lng = point[0];
        const lat = point[1];
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        lngs.push(normalizeLng(lng));
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }

  if (lngs.length === 0) return null;

  const sorted = Float64Array.from(lngs);
  sorted.sort();

  let maxGap = (sorted[0] + 360) - sorted[sorted.length - 1];
  let gapIndex = -1;
  for (let i = 0; i < sorted.length - 1; i++) {
    const gap = sorted[i + 1] - sorted[i];
    if (gap > maxGap) {
      maxGap = gap;
      gapIndex = i;
    }
  }

  const minLng = gapIndex === -1 ? sorted[0] : sorted[gapIndex + 1];
  const maxLng = gapIndex === -1 ? sorted[sorted.length - 1] : sorted[gapIndex] + 360;

  return {
    minLng: round2(minLng), minLat: round2(minLat), maxLng: round2(maxLng), maxLat: round2(maxLat),
  };
}

export function getPolygons(geometry: GeoJsonGeometry | null | undefined): PolygonCoords[] | null {
  if (!geometry) return null;
  if (geometry.type === 'Polygon') {
    return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0
      ? [geometry.coordinates as PolygonCoords]
      : null;
  }
  if (geometry.type === 'MultiPolygon') {
    return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0
      ? (geometry.coordinates as PolygonCoords[])
      : null;
  }
  if (geometry.type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
    const collected: PolygonCoords[] = [];
    for (const child of geometry.geometries) {
      const childPolys = getPolygons(child);
      if (childPolys) {
        for (const poly of childPolys) {
          collected.push(poly);
        }
      }
    }
    return collected.length > 0 ? collected : null;
  }
  return null;
}

export function buildFeature(iso3: string, polygons: PolygonCoords[]): NormalizedCountryFeature | null {
  const bounds = computeBounds(polygons);
  if (!bounds) return null;
  return {
    type: 'Feature',
    properties: { iso3, ...bounds },
    geometry: polygons.length === 1
      ? { type: 'Polygon', coordinates: polygons[0] }
      : { type: 'MultiPolygon', coordinates: polygons },
  };
}

export function pushPolygons<K extends string>(
  map: Map<K, PolygonCoords[]>,
  key: K,
  polygons: PolygonCoords[],
): boolean {
  const existing = map.get(key);
  if (existing) {
    for (const poly of polygons) existing.push(poly);
    return true;
  }
  map.set(key, [...polygons]);
  return false;
}

export function appendNormalizedFeatures(
  filePath: string,
  byIso3: Map<string, PolygonCoords[]>,
  featureProps: CountryFeatureProps[],
): void {
  if (byIso3.size === 0) return;
  const fd = fs.openSync(filePath, 'a');
  try {
    for (const [iso3, polygons] of byIso3) {
      const normalized = buildFeature(iso3, polygons);
      if (!normalized) continue;
      featureProps.push(normalized.properties);
      fs.writeSync(fd, `${JSON.stringify(normalized)}\n`);
    }
  } finally {
    fs.closeSync(fd);
  }
}

export async function forEachProperties(
  filePath: string,
  onProperties: (properties: Record<string, unknown> | null | undefined) => void,
): Promise<void> {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, 'utf8'),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = (line.startsWith('\u001e') ? line.slice(1) : line).trim();
    if (!trimmed) continue;
    const geomIdx = trimmed.indexOf(',"geometry"');
    const slice = geomIdx !== -1 ? `${trimmed.slice(0, geomIdx)}}` : trimmed;
    const parsed = JSON.parse(slice) as RawFeature;
    onProperties(parsed.properties);
  }
}

export async function forEachFeature(
  filePath: string,
  onFeature: (feature: RawFeature) => void,
): Promise<void> {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, 'utf8'),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = (line.startsWith('\u001e') ? line.slice(1) : line).trim();
    if (!trimmed) continue;
    onFeature(JSON.parse(trimmed) as RawFeature);
  }
}
