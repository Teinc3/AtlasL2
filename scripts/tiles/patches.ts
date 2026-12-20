import fs from 'node:fs';
import { CGAZ_REF_CODES, PATHS } from './config';
import { runGdal } from './docker';
import { buildFeature, cleanCode, forEachFeature, getPolygons, pushPolygons } from './geojson';
import type {
  CgazReferenceCode,
  GeoJsonGeometry,
  NormalizedCountryFeature,
  PolygonCoords,
  RawFeature,
} from './types';

const CGAZ_REF_SET = new Set<string>(CGAZ_REF_CODES);

function writeJsonlFeatures(
  filePath: string,
  entries: Array<{ part: string; geometry: GeoJsonGeometry }>,
): void {
  const fd = fs.openSync(filePath, 'w');
  try {
    for (const entry of entries) {
      fs.writeSync(
        fd,
        `${JSON.stringify({ type: 'Feature', properties: { part: entry.part }, geometry: entry.geometry })}\n`,
      );
    }
  } finally {
    fs.closeSync(fd);
  }
}

export async function extractCgazReferences(): Promise<Map<CgazReferenceCode, GeoJsonGeometry>> {
  fs.rmSync(PATHS.cgazRef, { force: true });
  const whereCodes = CGAZ_REF_CODES.map((code) => `'${code}'`).join(', ');
  console.log(`Extracting [${CGAZ_REF_CODES.join(', ')}] reference polygons from geoBoundaries CGAZ ...`);
  runGdal([
    '-f', 'GeoJSONSeq',
    '-where', `shapeGroup IN (${whereCodes})`,
    '/data/cgaz_ref.geojsonl',
    '/data/raw/geoBoundariesCGAZ_ADM0.geojson',
  ]);

  const refs = new Map<CgazReferenceCode, GeoJsonGeometry>();
  await forEachFeature(PATHS.cgazRef, (feature) => {
    const code = cleanCode(feature.properties?.shapeGroup);
    if (CGAZ_REF_SET.has(code) && feature.geometry && getPolygons(feature.geometry)) {
      refs.set(code as CgazReferenceCode, feature.geometry);
    }
  });

  const missing = CGAZ_REF_CODES.filter((code) => !refs.has(code));
  if (missing.length > 0) {
    throw new Error(`Missing CGAZ reference polygons [${missing.join(', ')}] in ${PATHS.cgazRef}`);
  }

  return refs;
}

export async function splitKashmir(
  xjkFeature: RawFeature,
  refs: Map<CgazReferenceCode, GeoJsonGeometry>,
): Promise<number> {
  const xjkGeom = xjkFeature.geometry;
  const pakGeom = refs.get('PAK');
  const chnGeom = refs.get('CHN');
  const indGeom = refs.get('IND');
  if (!xjkGeom || !pakGeom || !chnGeom || !indGeom) {
    throw new Error('Missing XJK, PAK, CHN, or IND geometry for Kashmir split.');
  }

  fs.rmSync(PATHS.kashmirSplit, { force: true });
  writeJsonlFeatures(PATHS.kashmirIn, [
    { part: 'XJK', geometry: xjkGeom },
    { part: 'PAK', geometry: pakGeom },
    { part: 'CHN', geometry: chnGeom },
    { part: 'IND', geometry: indGeom },
  ]);

  const sql = [
    'WITH',
    'xjk AS (SELECT geometry AS g FROM kashmir_in WHERE part = \'XJK\'),',
    'bbox AS (SELECT BuildMbr(MbrMinX(g) - 0.2, MbrMinY(g) - 0.2, MbrMaxX(g) + 0.2, MbrMaxY(g) + 0.2, ST_SRID(g)) AS mbr FROM xjk),',
    'pak_c AS (SELECT ST_Intersection(k.geometry, b.mbr) AS g FROM kashmir_in k, bbox b WHERE k.part = \'PAK\'),',
    'chn_c AS (SELECT ST_Intersection(k.geometry, b.mbr) AS g FROM kashmir_in k, bbox b WHERE k.part = \'CHN\'),',
    'ind_c AS (SELECT ST_Intersection(k.geometry, b.mbr) AS g FROM kashmir_in k, bbox b WHERE k.part = \'IND\'),',
    'pak_m AS (SELECT ST_Difference(ST_Difference(ST_Buffer(p.g, 0.01), i.g), c.g) AS g FROM pak_c p, ind_c i, chn_c c),',
    'chn_m AS (SELECT ST_Difference(ST_Difference(ST_Buffer(c.g, 0.01), i.g), pm.g) AS g FROM chn_c c, ind_c i, pak_m pm)',
    'SELECT \'PAK\' AS iso3, ST_Intersection(xjk.g, pak_m.g) AS geometry FROM xjk, pak_m',
    'UNION ALL',
    'SELECT \'CHN\' AS iso3, ST_Intersection(ST_Difference(xjk.g, pak_m.g), chn_m.g) AS geometry FROM xjk, pak_m, chn_m',
    'UNION ALL',
    'SELECT \'IND\' AS iso3, ST_Difference(ST_Difference(xjk.g, pak_m.g), chn_m.g) AS geometry FROM xjk, pak_m, chn_m',
  ].join(' ');

  console.log('Splitting Kashmir (XJK) along Line of Control via GDAL SpatiaLite ...');
  runGdal([
    '-f', 'GeoJSONSeq',
    '-dialect', 'sqlite',
    '-explodecollections',
    '-sql', sql,
    '/data/kashmir_split.geojsonl',
    '/data/kashmir_in.geojsonl',
  ]);

  let appended = 0;
  const seen = new Set<string>();
  const dissolveFd = fs.openSync(PATHS.dissolveIn, 'a');
  try {
    await forEachFeature(PATHS.kashmirSplit, (feature) => {
      const iso3 = cleanCode(feature.properties?.iso3);
      if ((iso3 !== 'PAK' && iso3 !== 'CHN' && iso3 !== 'IND') || !getPolygons(feature.geometry)) {
        return;
      }
      fs.writeSync(
        dissolveFd,
        `${JSON.stringify({ type: 'Feature', properties: { iso3 }, geometry: feature.geometry })}\n`,
      );
      seen.add(iso3);
      appended++;
    });
  } finally {
    fs.closeSync(dissolveFd);
  }
  const missing = (['PAK', 'CHN', 'IND'] as const).filter((code) => !seen.has(code));
  if (missing.length > 0) {
    throw new Error(`Kashmir split produced no valid geometry for [${missing.join(', ')}].`);
  }
  console.log(`Appended ${appended} Kashmir split polygon(s) into dissolve queue.`);
  return appended;
}

export async function splitKosovo(
  srbFeature: RawFeature,
  refs: Map<CgazReferenceCode, GeoJsonGeometry>,
): Promise<NormalizedCountryFeature[]> {
  const fmGeom = srbFeature.geometry;
  const xkxGeom = refs.get('XKX');
  const srbGeom = refs.get('SRB');
  if (!fmGeom || !xkxGeom || !srbGeom) {
    throw new Error('Missing FieldMaps SRB or CGAZ XKX/SRB geometry for Kosovo split.');
  }

  fs.rmSync(PATHS.kosovoSplit, { force: true });
  writeJsonlFeatures(PATHS.kosovoIn, [
    { part: 'FM_SRB', geometry: fmGeom },
    { part: 'CGAZ_XKX', geometry: xkxGeom },
    { part: 'CGAZ_SRB', geometry: srbGeom },
  ]);

  const sql = [
    'WITH',
    'fm AS (SELECT geometry AS g FROM kosovo_in WHERE part = \'FM_SRB\'),',
    'mask AS (SELECT ST_Difference(ST_Buffer(x.geometry, 0.01), s.geometry) AS g FROM kosovo_in x, kosovo_in s WHERE x.part = \'CGAZ_XKX\' AND s.part = \'CGAZ_SRB\')',
    'SELECT \'XKX\' AS iso3, ST_Intersection(fm.g, mask.g) AS geometry FROM fm, mask',
    'UNION ALL',
    'SELECT \'SRB\' AS iso3, ST_Difference(fm.g, mask.g) AS geometry FROM fm, mask',
  ].join(' ');

  console.log('Splitting Kosovo (XKX) from Serbia (SRB) via GDAL SpatiaLite ...');
  runGdal([
    '-f', 'GeoJSONSeq',
    '-dialect', 'sqlite',
    '-explodecollections',
    '-sql', sql,
    '/data/kosovo_split.geojsonl',
    '/data/kosovo_in.geojsonl',
  ]);

  const byIso3 = new Map<'XKX' | 'SRB', PolygonCoords[]>();
  await forEachFeature(PATHS.kosovoSplit, (feature) => {
    const iso3 = cleanCode(feature.properties?.iso3);
    if (iso3 !== 'XKX' && iso3 !== 'SRB') return;
    const polygons = getPolygons(feature.geometry);
    if (!polygons) return;
    pushPolygons(byIso3, iso3, polygons);
  });

  const features: NormalizedCountryFeature[] = [];
  for (const code of ['SRB', 'XKX'] as const) {
    const polygons = byIso3.get(code);
    if (!polygons || polygons.length === 0) {
      throw new Error(`Kosovo split produced no valid geometry for ${code}.`);
    }
    const normalized = buildFeature(code, polygons);
    if (!normalized) {
      throw new Error(`Failed to compute bounds for split feature ${code}.`);
    }
    features.push(normalized);
  }

  console.log(`Split FieldMaps SRB into ${features.map((f) => f.properties.iso3).join(' + ')}.`);
  return features;
}
