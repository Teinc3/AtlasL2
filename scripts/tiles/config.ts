import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CgazReferenceCode } from './types';

export const SOURCE_URL = 'https://data.fieldmaps.io/adm0/osm/intl/adm0_polygons.parquet';
export const CGAZ_URL = 'https://github.com/wmgeolab/geoBoundaries/raw/main/releaseData/CGAZ/geoBoundariesCGAZ_ADM0.geojson';
export const GDAL_IMAGE = 'ghcr.io/osgeo/gdal:alpine-normal-latest';
export const TIPPECANOE_IMAGE = 'versatiles/versatiles-tippecanoe:latest';

export const SKIP_CODES = new Set<string>([
  'ATA', // Antarctica
  'XDI', // Doumeira Islands
  'XHI', // Hans Island
  'XIK', // Imia/Kardak
  'XLR', // Liancourt Rocks
  'XMA', // Machias Seal Island
  'XSI', // Spratly Islands
]);

export const LAND_X_REMAP: Readonly<Record<string, string>> = {
  XAB: 'SDN', // Abyei
  XAC: 'CHN', // Aksai Chin
  XAP: 'IND', // Arunachal Pradesh
  XCE: 'IND', // Chumar East
  XCH: 'IND', // Chumar
  XCR: 'COD', // Congo River
  XDE: 'IND', // Demchok
  XDS: 'BTN', // Dramana-Shakatoe
  XHT: 'EGY', // Hala'ib Triangle
  XIB: 'BRA', // Isla Brasilera
  XIT: 'KEN', // Ilemi Triangle
  XJL: 'ISR', // Israel-Palestine No Man's Land
  XJN: 'IND', // Jadh-Nelang
  XKA: 'IND', // Kalapani
  XKO: 'BFA', // Koualou
  XKT: 'TJK', // Koktash-Khoji Alo
  XKU: 'IND', // Kauirik
  XLB: 'IND', // Lapthal-Bara Hoti
  XLE: 'KGZ', // Leilek
  XMB: 'FRA', // Mont Blanc
  XMO: 'DEU', // Moselle River
  XMS: 'SDN', // Bi'r Tawil
  XSP: 'IND', // Shipki Pass
  XUK: 'CYP', // Akrotiri and Dhekelia (UK bases in Cyprus)
  XVO: 'TJK', // Vorukh NW-Ak Sai
};

export const ISLAND_X_REMAP: Readonly<Record<string, string>> = {
  CPT: 'FRA', // Clipperton Island
  XKI: 'RUS', // Kuril Islands
  XPI: 'CHN', // Paracel Islands
  XSK: 'JPN', // Senkaku Islands
};

export const LAND_DISSOLVE_TARGETS = new Set<string>([...Object.values(LAND_X_REMAP), 'PAK']);

export const CGAZ_REF_CODES: readonly CgazReferenceCode[] = ['PAK', 'CHN', 'IND', 'XKX', 'SRB'];

export const REQUIRED_CODES = [
  'TWN', 'PSE', 'SSD', 'ESH', 'SOM', 'GIB', 'HKG', 'MAC', 'PRI',
  'FRA', 'NOR', 'RUS', 'USA', 'CYP', 'IND', 'CHN', 'PAK', 'XKX', 'SRB',
  'EGY', 'SDN', 'ISR',
] as const;

export const FRENCH_DOM_CODES = ['GLP', 'MTQ', 'GUF', 'REU', 'MYT'] as const;

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');
const geoDir = path.join(repoRoot, 'data', 'geo');
const rawDir = path.join(geoDir, 'raw');

export const PATHS = {
  repoRoot,
  geoDir,
  rawDir,
  rawParquet: path.join(rawDir, 'adm0_polygons.parquet'),
  rawGeoJsonl: path.join(rawDir, 'adm0_polygons.geojsonl'),
  cgazGeoJson: path.join(rawDir, 'geoBoundariesCGAZ_ADM0.geojson'),
  cgazRef: path.join(geoDir, 'cgaz_ref.geojsonl'),
  kashmirIn: path.join(geoDir, 'kashmir_in.geojsonl'),
  kashmirSplit: path.join(geoDir, 'kashmir_split.geojsonl'),
  kosovoIn: path.join(geoDir, 'kosovo_in.geojsonl'),
  kosovoSplit: path.join(geoDir, 'kosovo_split.geojsonl'),
  dissolveIn: path.join(geoDir, 'dissolve_in.geojsonl'),
  dissolveOut: path.join(geoDir, 'dissolve_out.geojsonl'),
  tmpGeoJsonl: path.join(geoDir, 'world.tmp.geojsonl'),
  verifyOut: path.join(geoDir, 'verify_iso3.geojsonl'),
  pmtiles: path.join(geoDir, 'world.pmtiles'),
  metadata: path.join(repoRoot, 'data', 'country_metadata.json'),
} as const;

export const TEMP_PATHS: readonly string[] = [
  PATHS.cgazRef, PATHS.kashmirIn, PATHS.kashmirSplit, PATHS.kosovoIn, PATHS.kosovoSplit,
  PATHS.dissolveIn, PATHS.dissolveOut, PATHS.tmpGeoJsonl, PATHS.verifyOut,
];
