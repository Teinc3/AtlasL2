import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PATHS } from './config';
import { reconcileObservations } from './reconcile';
import { resolveLanguages, resolveObservations, resolveTerritories, validatePolicy } from './resolve';
import { buildObservations } from './speakers';
import { buildLanguages, buildTerritories } from './spine';
import type {
  LanguageRecord, TerritoryRecord, ObservationRecord,
  MacrolanguagePolicy, ReconciledRecord, ReconcileDecisions,
} from './types';

function writeJson(dir: string, file: string, data: unknown): void {
  fs.writeFileSync(path.join(dir, file), JSON.stringify(data));
}

function findRec(records: ReconciledRecord[], iso3: string): ReconciledRecord | undefined {
  return records.find((r) => r.iso3 === iso3);
}

function checkResolve(
  languages: Record<string, LanguageRecord>, territories: Record<string, TerritoryRecord>,
  observations: ObservationRecord[], cldrBase: ObservationRecord, jpBase: ObservationRecord,
): void {
  // Policy validation: reject missing macrolanguage entries and non-member targets
  const policy: MacrolanguagePolicy = {
    uzb: { default: 'uzn', rules: [{ script: 'Arab', target: 'uzs' }] },
    fas: { default: null },
  };
  assert.throws(() => validatePolicy({}, languages, observations));
  assert.throws(() => validatePolicy({ uzb: { default: 'eng' } }, languages, observations));
  validatePolicy(policy, languages, observations);

  // Language filter: keep only living individual ISO 639-3 codes
  const resolvedLangs = resolveLanguages(languages);
  assert.ok('eng' in resolvedLangs);
  assert.ok('uzs' in resolvedLangs);
  assert.equal('lat' in resolvedLangs, false);
  assert.equal('uzb' in resolvedLangs, false);

  // Territory name backfill: countries-list + inline Clipperton Island fallback
  const resolvedTerrs = resolveTerritories(territories);
  assert.equal(resolvedTerrs.TWN.name, 'Taiwan');
  assert.equal(resolvedTerrs.CPT.name, 'Clipperton Island');

  // Observation resolution: filter non-living/unmapped, route/drop macros, dedup CLDR & JP
  const resolvedObs = resolveObservations(
    [
      ...observations,
      { ...cldrBase, iso3: 'lat', raw_lang_code: 'la' },
      { ...cldrBase, iso3: 'fas', raw_lang_code: 'fa', flags: ['macrolanguage'] },
      {
        ...cldrBase, iso3: 'uzb', raw_lang_code: 'uz', population_pct: 85, total: 850,
        official_status: 'official', flags: ['macrolanguage'],
      },
      {
        ...cldrBase, iso3: 'uzb', raw_lang_code: 'uz_Cyrl', population_pct: 20, total: 200,
        official_status: 'official', flags: ['macrolanguage'],
      },
      { ...cldrBase, iso3: 'pes', raw_lang_code: 'pes', population_pct: 40, total: 400 },
      { ...cldrBase, iso3: 'pes', raw_lang_code: 'pes_Arab', population_pct: 10, total: 100 },
      { ...jpBase, iso3: 'ron', l1: 100, total: 100, people_group_count: 1 },
      { ...jpBase, iso3: 'ron', l1: 50, total: 50, people_group_count: 1, flags: ['retired_mapped'] },
    ],
    languages, resolvedTerrs, policy,
  );

  const findRes = (src: string, iso3: string): ObservationRecord | undefined => {
    return resolvedObs.find((o) => o.source_id === src && o.country_iso3 === 'NAM' && o.iso3 === iso3);
  };

  assert.deepEqual(findRes('cldr', 'uzs')?.flags, []);
  assert.equal(findRes('cldr', 'zzz'), undefined);
  assert.equal(findRes('cldr', 'lat'), undefined);
  assert.equal(findRes('cldr', 'fas'), undefined);
  assert.equal(findRes('cldr', 'uzn')?.population_pct, 100);
  assert.equal(findRes('cldr', 'pes')?.population_pct, 40);
  assert.equal(findRes('joshua_project', 'ron')?.total, 150);
  assert.equal(findRes('joshua_project', 'ron')?.people_group_count, 2);
}

function checkReconcile(
  languages: Record<string, LanguageRecord>, territories: Record<string, TerritoryRecord>,
  cldrBase: ObservationRecord, jpBase: ObservationRecord,
): void {
  const synthLangs: Record<string, LanguageRecord> = {
    ...languages,
    arb: languages.eng,
    ext: { ...languages.eng, aes_level: 6 },
    rev: { ...languages.eng, aes_level: 6 },
    mor: { ...languages.eng, aes_level: 4 },
  };
  const synthTerrs: Record<string, TerritoryRecord> = {
    ...territories,
    NAM: { ...territories.NAM, population: 2_000_000 },
  };

  const obsList: ObservationRecord[] = [
    // CLDR rescale to WB pop + clamp (>100% clamped to 2,000,000) and cldr_high_l2 flag.
    { ...cldrBase, iso3: 'eng', population_pct: 120, total: 9_999_999 },
    // Standard Arabic (arb) must stay L2-only (l1=0, l2=total) and skip cldr_high_l2.
    { ...cldrBase, iso3: 'arb', population_pct: 60 },
    // Overlap where CLDR > JP: l1=jp, l2=cldr-jp, total=cldr.
    { ...cldrBase, iso3: 'cmn', population_pct: 30 },
    { ...jpBase, iso3: 'cmn', total: 200_000 },
    // Overlap where JP >= 2x CLDR & diff >= 250k: default uses max(cldr, jp) and flags jp_gt_cldr.
    { ...cldrBase, iso3: 'ron', population_pct: 10 },
    { ...jpBase, iso3: 'ron', total: 600_000 },
    // JP-only aes=6 auto-drops; CLDR aes=6 is retained.
    { ...jpBase, iso3: 'ext', total: 50_000 },
    { ...cldrBase, iso3: 'rev', population_pct: 1 },
    // Endangered aes=4 >= 100k triggers aes_endangered bucket.
    { ...jpBase, iso3: 'mor', total: 120_000 },
  ];

  // Pass 1: no decisions — verify defaults, auto-drop, and all 3 conflict buckets.
  const base = reconcileObservations(obsList, synthLangs, synthTerrs, {});

  assert.equal(base.droppedAes6, 1);
  assert.equal(findRec(base.records, 'ext'), undefined);
  assert.equal(findRec(base.records, 'rev')?.total, 20_000);
  assert.equal(findRec(base.records, 'eng')?.total, 2_000_000);
  assert.equal(findRec(base.records, 'arb')?.l1, 0);
  assert.equal(findRec(base.records, 'arb')?.l2, 1_200_000);
  assert.equal(findRec(base.records, 'cmn')?.l1, 200_000);
  assert.equal(findRec(base.records, 'cmn')?.l2, 400_000);
  assert.equal(findRec(base.records, 'ron')?.l1, 600_000);
  assert.equal(findRec(base.records, 'ron')?.l2, 0);

  const reasonsOf = (iso3: string) => base.pending.find((p) => p.iso3 === iso3)?.reasons ?? [];
  assert.deepEqual(reasonsOf('eng'), ['cldr_high_l2']);
  assert.deepEqual(reasonsOf('arb'), []);
  assert.deepEqual(reasonsOf('ron'), ['jp_gt_cldr']);
  assert.deepEqual(reasonsOf('mor'), ['aes_endangered']);

  // Pass 2: exercise all 5 decision actions and confirm pending queue clears.
  const decisions: ReconcileDecisions = {
    'NAM:eng': { action: 'keep_default' },
    'NAM:ron': { action: 'use_cldr' },
    'NAM:cmn': { action: 'use_jp' },
    'NAM:mor': { action: 'drop', note: 'ethnic proxy' },
    'NAM:arb': {
      action: 'set', total: 800_000,
      source: { name: 'Fixture Census', year: 2024, url: 'https://example.org/census' },
    },
  };
  const resolved = reconcileObservations(obsList, synthLangs, synthTerrs, decisions);

  assert.equal(resolved.pending.length, 0);
  assert.equal(resolved.droppedByDecision, 1);
  assert.equal(resolved.records.filter((r) => r.decision !== null).length, 4);
  assert.equal(findRec(resolved.records, 'eng')?.decision, 'keep_default');
  assert.equal(findRec(resolved.records, 'ron')?.total, 200_000);
  assert.equal(findRec(resolved.records, 'ron')?.l1, 200_000);
  assert.equal(findRec(resolved.records, 'cmn')?.total, 200_000);
  assert.equal(findRec(resolved.records, 'mor'), undefined);
  assert.equal(findRec(resolved.records, 'arb')?.l1, 0);
  assert.equal(findRec(resolved.records, 'arb')?.l2, 800_000);

  assert.throws(
    () => reconcileObservations(
      obsList, synthLangs, synthTerrs, { 'NAM:arb': { action: 'set', total: 800_000 } },
    ),
    /requires source/,
  );
}

export async function runSelfCheck(): Promise<void> {
  assert.equal(PATHS.repoRoot, process.cwd());
  assert.equal(fs.existsSync(PATHS.wbCsv), true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-sources-'));
  try {
    const [silDir, glottoDir, cldrDir, jpDir] = [
      'sil', 'glottolog', 'cldr', 'jp'
    ].map((name) => {
      const dir = path.join(tmp, name);
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    });
    const wbCsv = path.join(tmp, 'wb.csv');
    const jpCsv = path.join(jpDir, 'jp.csv');
    const put = (dir: string, file: string, lines: string[]): void => {
      fs.writeFileSync(path.join(dir, file), `${lines.join('\n')}\n`);
    };

    // Minimal synthetic fixtures for upstream tables:
    // SIL: active scopes/types, macrolanguage link (incl. retired member 'ret'), 1-to-1 vs split retirements
    // Glottolog: 'language' vs 'dialect' dedup and AES endangerment lookup.
    // CLDR: NA ("Namibia"), TW, XK->XKK override, CP, non-territory USD, aliases (deprecated/macrolanguage/overlong)
    put(silDir, 'iso-639-3.tab', [
      'Id\tPart2B\tPart2T\tPart1\tScope\tLanguage_Type\tRef_Name\tComment',
      'eng\teng\teng\ten\tI\tL\tEnglish\t',
      'lat\tlat\tlat\tla\tI\tA\tLatin\t',
      'fas\tper\tfas\tfa\tM\tL\tPersian\t',
      'pes\t\t\t\tI\tL\tIranian Persian\t',
      'ron\trum\tron\tro\tI\tL\tRomanian\t',
      'heb\theb\theb\the\tI\tL\tHebrew\t',
      'uzb\tuzb\tuzb\tuz\tM\tL\tUzbek\t',
      'uzs\t\t\t\tI\tL\tSouthern Uzbek\t',
      'uzn\t\t\t\tI\tL\tNorthern Uzbek\t',
      'cmn\t\t\t\tI\tL\tMandarin Chinese\t',
      'zho\tchi\tzho\tzh\tM\tL\tChinese\t',
    ]);
    put(silDir, 'iso-639-3-macrolanguages.tab', [
      'M_Id\tI_Id\tI_Status', 'fas\tpes\tA', 'fas\tret\tR', 'uzb\tuzs\tA', 'uzb\tuzn\tA',
    ]);
    put(silDir, 'iso-639-3_Retirements.tab', [
      'Id\tRef_Name\tRet_Reason\tChange_To\tRet_Remedy\tEffective',
      'mol\tMoldavian\tM\tron\t\t2008-11-03', 'hbs\tSerbo-Croatian\tS\t\tsplit\t2000-02-18',
    ]);
    put(glottoDir, 'codes.csv', ['ID,Parameter_ID,Name,Description', 'aes_ns,aes,not endangered,']);
    put(glottoDir, 'values.csv', ['ID,Language_ID,Parameter_ID,Value,Code_ID', 'v1,stan1293,aes,1,aes_ns']);
    put(glottoDir, 'languages.csv', [
      'ID,Name,Macroarea,Latitude,Longitude,ISO639P3code,Level,Countries,Family_ID',
      'indo1319,Indo-European,,,,,,,',
      'dial1234,English Dialect,Eurasia,52,0,eng,dialect,GB,indo1319',
      'stan1293,Standard English,Eurasia,51.5,-0.1,eng,language,GB;US,indo1319',
    ]);

    writeJson(cldrDir, 'codeMappings.json', {
      supplemental: {
        codeMappings: {
          NA: { _numeric: '516', _alpha3: 'NAM', _fips10: 'WA' },
          XK: { _numeric: '983', _alpha3: 'XKK', _fips10: 'KV' },
          TW: { _numeric: '158', _alpha3: 'TWN' },
          CP: { _numeric: '999', _alpha3: 'CPT' },
          USD: { _numeric: '840' },
        },
      },
    });
    writeJson(cldrDir, 'territoryInfo.json', {
      supplemental: {
        territoryInfo: {
          NA: {
            _population: '2500000',
            languagePopulation: {
              uz_Arab: { _populationPercent: '10', _officialStatus: 'official' },
              iw: { _populationPercent: '5' }, cmn: { _populationPercent: '3' },
              mol: { _populationPercent: '2' }, zzz: { _populationPercent: '1' },
            },
          },
          TW: { _population: '23500000' }, XK: { _population: '1800000' }, CP: { _population: '1' },
        },
      },
    });
    writeJson(cldrDir, 'aliases.json', {
      supplemental: {
        metadata: {
          alias: {
            languageAlias: {
              iw: { _replacement: 'he', _reason: 'deprecated' },
              cmn: { _replacement: 'zh', _reason: 'macrolanguage' },
              mol: { _replacement: 'ro', _reason: 'overlong' },
            },
          },
        },
      },
    });

    // World Bank fixture (with '..' missing GDP and 'WLD' aggregate to drop) and Joshua Project fixture
    // matching the real title banner, ROG3 FIPS-10 codes (TW/WA/KV), duplicate rows to sum, and footer.
    fs.writeFileSync(
      wbCsv,
      [
        'Country Name,Country Code,"Population, total [SP.POP.TOTL]","GDP (current US$) [NY.GDP.MKTP.CD]","GDP, PPP (current international $) [NY.GDP.MKTP.PP.CD]","GDP per capita (current US$) [NY.GDP.PCAP.CD]","GDP per capita, PPP (current international $) [NY.GDP.PCAP.PP.CD]"',
        'Namibia,NAM,2600000,..,12000,..,4600', 'World,WLD,8000000000,1,2,3,4',
      ].join('\n'),
    );
    fs.writeFileSync(
      jpCsv,
      [
        'Joshua Project People Group Data', '', 'ROG3,ROL3,Population',
        'TW,cmn,100', 'WA,eng,100', 'WA,eng,250', 'KV,ron,50', '',
        '"Joshua Project welcomes corrections / updates to this data."', 'Email:,info@joshuaproject.net',
      ].join('\n'),
    );

    // Merged glottolog language metadata checks
    const { languages, lookups: langLookups } = await buildLanguages(silDir, glottoDir);
    assert.equal(languages.eng.language_type, 'L');
    assert.equal(languages.lat.language_type, 'A');
    assert.equal(languages.fas.scope, 'M');
    assert.deepEqual(languages.fas.member_ids, ['pes']);
    assert.equal(langLookups.retiredToIso3.get('mol'), 'ron');
    assert.equal(langLookups.retiredToIso3.has('hbs'), false);
    assert.equal(languages.eng.glottocode, 'stan1293');
    assert.equal(languages.eng.aes_level, 1);
    assert.equal(languages.eng.aes_status, 'not endangered');

    // Merged country metadata checks
    const { territories, lookups: terrLookups } = buildTerritories(wbCsv, cldrDir);
    assert.equal(terrLookups.alpha2ToIso3.get('NA'), 'NAM');
    assert.equal(terrLookups.alpha2ToIso3.get('XK'), 'XKX');
    assert.equal(terrLookups.fipsToIso3.get('KV'), 'XKX');
    assert.equal(terrLookups.validTerritories.has('XKK'), false);
    assert.equal(territories.NAM.wb_gdp_nominal, null);
    assert.equal(territories.WLD, undefined);
    assert.equal(territories.TWN.population_source, 'cldr_fallback');
    assert.equal(territories.XKX.population_source, 'cldr_fallback');

    // Observation normalisation checks: script split, macrolanguage/alias/retired/unmapped flags,
    // Joshua Project aggregation (people_group_count), banner/footer stripping, and FIPS-10 overrides 
    const observations = buildObservations(cldrDir, jpCsv, terrLookups, langLookups);
    const findObs = (src: string, raw: string): ObservationRecord | undefined => {
      return observations.find((o) => o.source_id === src && o.raw_lang_code === raw);
    };
    assert.equal(findObs('cldr', 'uz_Arab')?.iso3, 'uzb');
    assert.equal(findObs('cldr', 'uz_Arab')?.script, 'Arab');
    assert.deepEqual(findObs('cldr', 'uz_Arab')?.flags, ['macrolanguage']);
    assert.equal(findObs('cldr', 'cmn')?.iso3, 'cmn');
    assert.deepEqual(findObs('cldr', 'cmn')?.flags, []);
    assert.equal(findObs('cldr', 'iw')?.iso3, 'heb');
    assert.equal(findObs('cldr', 'mol')?.iso3, 'ron');
    assert.deepEqual(findObs('cldr', 'mol')?.flags, ['retired_mapped']);
    assert.deepEqual(findObs('cldr', 'zzz')?.flags, ['unmapped_code']);
    assert.equal(findObs('joshua_project', 'cmn')?.country_iso3, 'TWN');
    assert.equal(findObs('joshua_project', 'eng')?.total, 350);
    assert.equal(findObs('joshua_project', 'eng')?.people_group_count, 2);
    assert.equal(findObs('joshua_project', 'ron')?.country_iso3, 'XKX');

    const cldrCmn = findObs('cldr', 'cmn')!;
    const jpEng = findObs('joshua_project', 'eng')!;
    checkResolve(languages, territories, observations, cldrCmn, jpEng);
    checkReconcile(languages, territories, cldrCmn, jpEng);

    console.log('sources self-check OK');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
