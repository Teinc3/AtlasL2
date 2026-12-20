export type PolygonCoords = number[][][];

export interface GeoJsonGeometry {
  type: string;
  coordinates?: unknown;
  geometries?: GeoJsonGeometry[];
}

export interface RawFeature {
  type: 'Feature';
  properties?: Record<string, unknown> | null;
  geometry?: GeoJsonGeometry | null;
}

export interface CountryBounds {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface CountryFeatureProps extends CountryBounds {
  iso3: string;
}

export type NormalizedGeometry =
  | { type: 'Polygon'; coordinates: PolygonCoords }
  | { type: 'MultiPolygon'; coordinates: PolygonCoords[] };

export interface NormalizedCountryFeature {
  type: 'Feature';
  properties: CountryFeatureProps;
  geometry: NormalizedGeometry;
}

export type CgazReferenceCode = 'PAK' | 'CHN' | 'IND' | 'XKX' | 'SRB';

export interface NormalizeResult {
  featureProps: CountryFeatureProps[];
  dissolvedDuplicates: number;
}

export interface PmtilesArchiveSummary {
  sizeBytes: number;
  minZoom: number;
  maxZoom: number;
  numAddressedTiles: number;
  generator?: string;
  tilestatsCount?: number;
}
