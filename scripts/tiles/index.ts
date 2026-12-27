import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDownloaded } from '../fetch';
import {
  CGAZ_URL,
  FRENCH_DOM_CODES,
  LAND_DISSOLVE_TARGETS,
  PATHS,
  REQUIRED_CODES,
  SOURCE_URL,
  TEMP_PATHS,
} from './config';
import {
  ensureRawGeoJsonl,
  extractPmtilesFeatureProps,
  readPmtilesSummary,
  runDissolveUnion,
  runTippecanoe,
} from './docker';
import {
  appendNormalizedFeatures,
  buildFeature,
  cleanCode,
  extractIso3,
  forEachFeature,
  forEachProperties,
  getPolygons,
  getRawIso3,
  pushPolygons,
} from './geojson';
import { extractCgazReferences, splitKashmir, splitKosovo } from './patches';
import type {
  CountryFeatureProps,
  NormalizeResult,
  PmtilesArchiveSummary,
  PolygonCoords,
  RawFeature,
} from './types';

function cleanupTempFiles(): void {
  for (const tempPath of TEMP_PATHS) {
    fs.rmSync(tempPath, { force: true });
  }
}

async function normalizeToGeoJsonl(): Promise<NormalizeResult> {
  console.log(`Streaming ${PATHS.rawGeoJsonl} (pass 1/2: count iso3) ...`);
  const counts = new Map<string, number>();
  let samplePropertyKeys: string[] | null = null;

  await forEachProperties(PATHS.rawGeoJsonl, (properties) => {
    if (samplePropertyKeys === null && properties) {
      samplePropertyKeys = Object.keys(properties);
    }
    const rawCode = getRawIso3(properties);
    if (rawCode === 'XJK' || rawCode === 'SRB') return;
    const iso3 = extractIso3(properties);
    if (!iso3) return;
    counts.set(iso3, (counts.get(iso3) ?? 0) + 1);
  });

  console.log(`Streaming ${PATHS.rawGeoJsonl} (pass 2/2: write ${PATHS.tmpGeoJsonl}) ...`);
  const featureProps: CountryFeatureProps[] = [];
  const duplicates = new Map<string, PolygonCoords[]>();
  let xjkFeature: RawFeature | null = null;
  let srbFeature: RawFeature | null = null;
  let dissolveInputCount = 0;
  let dissolvedDuplicates = 0;

  const outFd = fs.openSync(PATHS.tmpGeoJsonl, 'w');
  const dissolveFd = fs.openSync(PATHS.dissolveIn, 'w');
  try {
    await forEachFeature(PATHS.rawGeoJsonl, (feature) => {
      const rawCode = getRawIso3(feature.properties);
      const polygons = getPolygons(feature.geometry);
      if (rawCode === 'XJK' && polygons) {
        xjkFeature = feature;
        return;
      }
      if (rawCode === 'SRB' && polygons) {
        srbFeature = feature;
        return;
      }

      const iso3 = extractIso3(feature.properties);
      if (!iso3 || !polygons) return;

      if (LAND_DISSOLVE_TARGETS.has(iso3)) {
        dissolveInputCount++;
        fs.writeSync(
          dissolveFd,
          `${JSON.stringify({ type: 'Feature', properties: { iso3 }, geometry: feature.geometry })}\n`,
        );
        return;
      }

      if (counts.get(iso3) === 1) {
        const normalized = buildFeature(iso3, polygons);
        if (!normalized) return;
        featureProps.push(normalized.properties);
        fs.writeSync(outFd, `${JSON.stringify(normalized)}\n`);
        return;
      }

      if (pushPolygons(duplicates, iso3, polygons)) {
        dissolvedDuplicates++;
      }
    });
  } finally {
    fs.closeSync(dissolveFd);
    fs.closeSync(outFd);
  }

  appendNormalizedFeatures(PATHS.tmpGeoJsonl, duplicates, featureProps);

  if (xjkFeature || srbFeature) {
    const cgazRefs = await extractCgazReferences();
    if (xjkFeature) {
      dissolveInputCount += await splitKashmir(xjkFeature, cgazRefs);
    }
    if (srbFeature) {
      const kosovoFeatures = await splitKosovo(srbFeature, cgazRefs);
      for (const feature of kosovoFeatures) {
        featureProps.push(feature.properties);
      }
      fs.appendFileSync(
        PATHS.tmpGeoJsonl,
        kosovoFeatures.map((feature) => `${JSON.stringify(feature)}\n`).join(''),
      );
    }
  }

  if (dissolveInputCount > 0) {
    runDissolveUnion();
    const dissolvedByIso3 = new Map<string, PolygonCoords[]>();
    await forEachFeature(PATHS.dissolveOut, (feature) => {
      const iso3 = cleanCode(feature.properties?.iso3);
      const polygons = getPolygons(feature.geometry);
      if (!iso3 || !polygons) return;
      pushPolygons(dissolvedByIso3, iso3, polygons);
    });
    appendNormalizedFeatures(PATHS.tmpGeoJsonl, dissolvedByIso3, featureProps);
  }

  if (featureProps.length === 0) {
    throw new Error(
      `No valid ISO3 polygon features found in ${PATHS.rawGeoJsonl}. Sample property keys: [${(samplePropertyKeys ?? []).join(', ')}]`,
    );
  }

  return { featureProps, dissolvedDuplicates };
}

function printVerification(
  featureProps: CountryFeatureProps[],
  summary: PmtilesArchiveSummary,
  dissolvedDuplicates?: number,
): void {
  const byIso3 = new Map(featureProps.map((props) => [props.iso3, props]));

  const presentRequired = REQUIRED_CODES.filter((code) => byIso3.has(code));
  const missingRequired = REQUIRED_CODES.filter((code) => !byIso3.has(code));
  const separateDoms = FRENCH_DOM_CODES.filter((code) => byIso3.has(code));
  const mergedDoms = FRENCH_DOM_CODES.filter((code) => !byIso3.has(code));

  console.log('\n--- PMTiles Verification ---');
  console.log(
    `Output: ${PATHS.pmtiles} (${summary.sizeBytes.toLocaleString()} bytes, ${(summary.sizeBytes / (1024 * 1024)).toFixed(2)} MB)`,
  );
  console.log(
    `Archive: z${summary.minZoom}-${summary.maxZoom}, ${summary.numAddressedTiles.toLocaleString()} addressed tiles`
      + (summary.generator ? `, generator=${summary.generator}` : ''),
  );
  if (dissolvedDuplicates !== undefined) {
    console.log(
      `Unique iso3: ${byIso3.size} (dissolved ${dissolvedDuplicates} island duplicate(s), ${LAND_DISSOLVE_TARGETS.size} land-union target(s))`,
    );
  } else {
    console.log(
      `Unique iso3: ${byIso3.size}`
        + (summary.tilestatsCount !== undefined ? ` (tilestats countries count: ${summary.tilestatsCount})` : ''),
    );
  }
  console.log(
    `Required codes (${presentRequired.length}/${REQUIRED_CODES.length}): present=[${presentRequired.join(', ')}] missing=[${missingRequired.join(', ') || 'none'}]`,
  );
  for (const code of ['RUS', 'USA'] as const) {
    const props = byIso3.get(code);
    if (props) {
      console.log(
        `Antimeridian bounds ${code}: [${props.minLng}, ${props.minLat}, ${props.maxLng}, ${props.maxLat}]`,
      );
    }
  }
  console.log(
    `French DOMs: separate=[${separateDoms.join(', ') || 'none'}] inside FRA/absent=[${mergedDoms.join(', ') || 'none'}]`,
  );

  if (fs.existsSync(PATHS.metadata)) {
    const metadataCodes = Object.keys(
      JSON.parse(fs.readFileSync(PATHS.metadata, 'utf8')) as Record<string, unknown>,
    );
    const matched = metadataCodes.filter((code) => byIso3.has(code));
    const missingFromTiles = metadataCodes.filter((code) => !byIso3.has(code));
    console.log(
      `Metadata match: ${matched.length}/${metadataCodes.length} (missing from PMTiles: [${missingFromTiles.join(', ') || 'none'}])`,
    );
  }

  if (missingRequired.length > 0) {
    throw new Error(
      `PMTiles verification failed: missing required code(s) [${missingRequired.join(', ')}]`,
    );
  }
}

async function runVerifyOnly(): Promise<void> {
  if (!fs.existsSync(PATHS.pmtiles)) {
    throw new Error(
      `Archive not found at ${PATHS.pmtiles}. Run "npm run export-tiles" first.`,
    );
  }
  const summary = await readPmtilesSummary(PATHS.pmtiles);
  const featureProps = await extractPmtilesFeatureProps();
  printVerification(featureProps, summary);
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  if (args.has('--verify-only')) {
    await runVerifyOnly();
    return;
  }

  const refresh = args.has('--refresh');
  await ensureDownloaded(SOURCE_URL, PATHS.rawParquet, 'FieldMaps OSM ADM0', refresh);
  ensureRawGeoJsonl(refresh);
  await ensureDownloaded(CGAZ_URL, PATHS.cgazGeoJson, 'geoBoundaries CGAZ ADM0', refresh);

  try {
    const { featureProps, dissolvedDuplicates } = await normalizeToGeoJsonl();
    console.log(`Running tippecanoe via Docker (${featureProps.length} features) ...`);
    runTippecanoe();
    const summary = await readPmtilesSummary(PATHS.pmtiles);
    printVerification(featureProps, summary, dissolvedDuplicates);
  } finally {
    cleanupTempFiles();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
