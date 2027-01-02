import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SourceDownloadTarget } from './types';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = path.join(repoRoot, 'data');
const rawDir = path.join(dataDir, 'sources', 'raw');
const silDir = path.join(rawDir, 'sil');
const glottologDir = path.join(rawDir, 'glottolog');
const cldrDir = path.join(rawDir, 'cldr');
const jpDir = path.join(rawDir, 'joshua_project');
const stagedDir = path.join(dataDir, 'sources', 'staged');
const resolvedDir = path.join(dataDir, 'sources', 'resolved');
const reconciledDir = path.join(dataDir, 'sources', 'reconciled');

export const GLOTTOLOG_VERSION = 'v5.4';
export const ALPHA2_TO_ALPHA3_OVERRIDES: Readonly<Record<string, string>> = { XK: 'XKX' };
export const FIPS_TO_ISO3_OVERRIDES: Readonly<Record<string, string>> = {
  KV: 'XKX', // Kosovo
  NN: 'SXM', // Sint Maarten
  OD: 'SSD', // South Sudan
  RI: 'SRB', // Serbia
  UC: 'CUW', // Curacao
  XP: 'PSE', // West Bank / Gaza (Joshua Project code)
};

export const PATHS = {
  repoRoot,
  wbCsv: path.join(dataDir, 'countries', 'countries_worldbank.csv'),
  silDir,
  glottologDir,
  cldrDir,
  jpCsv: path.join(jpDir, 'AllPeoplesInCountry.csv'),
  stagedDir,
  languagesOut: path.join(stagedDir, 'languages.json'),
  territoriesOut: path.join(stagedDir, 'territories.json'),
  observationsOut: path.join(stagedDir, 'observations.json'),
  macrolanguagePolicy: path.join(dataDir, 'sources', 'macrolanguage_policy.json'),
  resolvedDir,
  resolvedLanguagesOut: path.join(resolvedDir, 'languages.json'),
  resolvedTerritoriesOut: path.join(resolvedDir, 'territories.json'),
  resolvedObservationsOut: path.join(resolvedDir, 'observations.json'),
  reconcileDecisions: path.join(dataDir, 'sources', 'reconcile_decisions.json'),
  reconciledDir,
  reconciledObservationsOut: path.join(reconciledDir, 'observations.json'),
} as const;

const SIL_BASE = 'https://iso639-3.sil.org/sites/iso639-3/files/downloads';
const GLOTTO_BASE = `https://raw.githubusercontent.com/glottolog/glottolog-cldf/${GLOTTOLOG_VERSION}/cldf`;
const CLDR_BASE = 'https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/cldr-core/supplemental';

const targetsFrom = (base: string, dir: string, files: string[], prefix: string): SourceDownloadTarget[] => {
  return files.map((file) => ({
    url: `${base}/${file}`,
    destPath: path.join(dir, file),
    label: `${prefix} ${file}`,
  }));
};

export const DOWNLOAD_TARGETS: readonly SourceDownloadTarget[] = [
  ...targetsFrom(SIL_BASE, silDir, ['iso-639-3.tab', 'iso-639-3-macrolanguages.tab', 'iso-639-3_Retirements.tab'], 'SIL'),
  ...targetsFrom(GLOTTO_BASE, glottologDir, ['languages.csv', 'values.csv', 'codes.csv'], `Glottolog ${GLOTTOLOG_VERSION}`),
  ...targetsFrom(CLDR_BASE, cldrDir, ['territoryInfo.json', 'aliases.json', 'codeMappings.json'], 'CLDR'),
  {
    url: 'https://joshuaproject.net/resources/datasets/1',
    destPath: PATHS.jpCsv,
    label: 'Joshua Project PGIC CSV',
  },
];
