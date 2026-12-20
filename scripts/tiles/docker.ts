import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';
import {
  GDAL_IMAGE,
  LAND_DISSOLVE_TARGETS,
  PATHS,
  TIPPECANOE_IMAGE,
} from './config';
import { cleanCode, forEachFeature } from './geojson';
import type { CountryFeatureProps, PmtilesArchiveSummary } from './types';

async function downloadAtomic(url: string, destPath: string, label: string): Promise<void> {
  console.log(`Downloading ${url} ...`);
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download ${label}: HTTP ${response.status}`);
  }

  const partPath = `${destPath}.part`;
  try {
    await pipeline(
      Readable.fromWeb(response.body as unknown as WebReadableStream),
      fs.createWriteStream(partPath),
    );
    fs.renameSync(partPath, destPath);
  } catch (err) {
    fs.rmSync(partPath, { force: true });
    throw err;
  }
}

export async function ensureDownloaded(
  url: string,
  destPath: string,
  label: string,
  refresh: boolean,
): Promise<void> {
  fs.mkdirSync(PATHS.rawDir, { recursive: true });
  if (!refresh && fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
    console.log(`Using cached ${label}: ${destPath}`);
    return;
  }
  await downloadAtomic(url, destPath, label);
}

export function runGdal(args: string[]): void {
  execFileSync(
    'docker',
    ['run', '--rm', '-v', `${PATHS.geoDir}:/data`, GDAL_IMAGE, 'ogr2ogr', ...args],
    { stdio: 'inherit' },
  );
}

export function ensureRawGeoJsonl(refresh: boolean): void {
  if (!refresh && fs.existsSync(PATHS.rawGeoJsonl) && fs.statSync(PATHS.rawGeoJsonl).size > 0) {
    console.log(`Using cached GeoJSONSeq: ${PATHS.rawGeoJsonl}`);
    return;
  }

  fs.rmSync(PATHS.rawGeoJsonl, { force: true });
  console.log('Converting Parquet to GeoJSONSeq via GDAL Docker ...');
  runGdal([
    '-f', 'GeoJSONSeq',
    '-t_srs', 'EPSG:4326',
    '/data/raw/adm0_polygons.geojsonl',
    '/data/raw/adm0_polygons.parquet',
  ]);
}

export function runDissolveUnion(): void {
  fs.rmSync(PATHS.dissolveOut, { force: true });
  console.log(
    `Topologically dissolving ${LAND_DISSOLVE_TARGETS.size} disputed-zone targets via GDAL ST_Union ...`,
  );
  runGdal([
    '-f', 'GeoJSONSeq',
    '-dialect', 'sqlite',
    '-explodecollections',
    '-sql', 'SELECT iso3, ST_Union(geometry) AS geometry FROM dissolve_in GROUP BY iso3',
    '/data/dissolve_out.geojsonl',
    '/data/dissolve_in.geojsonl',
  ]);
}

export function runTippecanoe(): void {
  execFileSync(
    'docker',
    [
      'run', '--rm',
      '--entrypoint', 'tippecanoe',
      '-v', `${PATHS.geoDir}:/data`,
      TIPPECANOE_IMAGE,
      '-o', '/data/world.pmtiles',
      '-l', 'countries',
      '-Z', '0',
      '-z', '8',
      '-P',
      '--no-feature-limit',
      '--no-tile-size-limit',
      '--detect-shared-borders',
      '--simplification=4',
      '--force',
      '/data/world.tmp.geojsonl',
    ],
    { stdio: 'inherit' },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function readPmtilesSummary(filePath: string): Promise<PmtilesArchiveSummary> {
  const sizeBytes = fs.statSync(filePath).size;
  const fd = fs.openSync(filePath, 'r');
  try {
    const source: Source = {
      getKey: () => filePath,
      async getBytes(offset: number, length: number): Promise<RangeResponse> {
        const buf = Buffer.alloc(length);
        fs.readSync(fd, buf, 0, length, offset);
        return {
          data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        };
      },
    };
    const archive = new PMTiles(source);
    const header = await archive.getHeader();
    const rawMeta: unknown = await archive.getMetadata();

    let generator: string | undefined;
    let tilestatsCount: number | undefined;
    if (isRecord(rawMeta)) {
      if (typeof rawMeta.generator === 'string') {
        generator = rawMeta.generator;
      }
      const tilestats = rawMeta.tilestats;
      if (isRecord(tilestats) && Array.isArray(tilestats.layers)) {
        const layer = tilestats.layers.find(
          (entry) => isRecord(entry) && entry.layer === 'countries',
        );
        if (isRecord(layer) && typeof layer.count === 'number') {
          tilestatsCount = layer.count;
        }
      }
    }

    return {
      sizeBytes,
      minZoom: header.minZoom,
      maxZoom: header.maxZoom,
      numAddressedTiles: header.numAddressedTiles,
      generator,
      tilestatsCount,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export async function extractPmtilesFeatureProps(): Promise<CountryFeatureProps[]> {
  fs.rmSync(PATHS.verifyOut, { force: true });
  try {
    console.log('Querying distinct iso3 and bounds from world.pmtiles via GDAL Docker ...');
    runGdal([
      '-f', 'GeoJSONSeq',
      '-dialect', 'sqlite',
      '-sql', 'SELECT DISTINCT iso3, minLng, minLat, maxLng, maxLat FROM countries',
      '/data/verify_iso3.geojsonl',
      '/data/world.pmtiles',
    ]);

    const byIso3 = new Map<string, CountryFeatureProps>();
    await forEachFeature(PATHS.verifyOut, (feature) => {
      const props = feature.properties;
      if (!props) return;
      const iso3 = cleanCode(props.iso3);
      if (!iso3 || byIso3.has(iso3)) return;
      byIso3.set(iso3, {
        iso3,
        minLng: Number(props.minLng),
        minLat: Number(props.minLat),
        maxLng: Number(props.maxLng),
        maxLat: Number(props.maxLat),
      });
    });

    return [...byIso3.values()];
  } finally {
    fs.rmSync(PATHS.verifyOut, { force: true });
  }
}
