import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PATHS } from './config';
import { buildObservations } from './speakers';
import { buildLanguages, buildTerritories } from './spine';
import type { ObservationRecord } from './types';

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
    const put = (dir: string, file: string, content: string): void => {
      fs.writeFileSync(path.join(dir, file), content);
    };

    // Minimal synthetic fixtures for upstream tables:
    // SIL: active scopes/types, macrolanguage link (incl. retired member 'ret'), 1-to-1 vs split retirements.
    // Glottolog: 'language' vs 'dialect' dedup and AES endangerment lookup.
    // CLDR: NA ("Namibia"), TW, XK->XKK override, non-territory USD, aliases (deprecated/macrolanguage/overlong).
    put(silDir, 'iso-639-3.tab', [
      'Id\tPart2B\tPart2T\tPart1\tScope\tLanguage_Type\tRef_Name\tComment',
      'eng\teng\teng\ten\tI\tL\tEnglish\t',
      'lat\tlat\tlat\tla\tI\tA\tLatin\t',
      'fas\tper\tfas\tfa\tM\tL\tPersian\t',
      'pes\t\t\t\tI\tL\tIranian Persian\t',
      'ron\trum\tron\tro\tI\tL\tRomanian\t',
      'heb\theb\theb\the\tI\tL\tHebrew\t',
      'uzb\tuzb\tuzb\tuz\tM\tL\tUzbek\t',
      'cmn\t\t\t\tI\tL\tMandarin Chinese\t',
      'zho\tchi\tzho\tzh\tM\tL\tChinese\t',
    ].join('\n'));
    put(silDir, 'iso-639-3-macrolanguages.tab', 'M_Id\tI_Id\tI_Status\nfas\tpes\tA\nfas\tret\tR\n');
    put(silDir, 'iso-639-3_Retirements.tab', 'Id\tRef_Name\tRet_Reason\tChange_To\tRet_Remedy\tEffective\nmol\tMoldavian\tM\tron\t\t2008-11-03\nhbs\tSerbo-Croatian\tS\t\tsplit\t2000-02-18\n');
    put(glottoDir, 'codes.csv', 'ID,Parameter_ID,Name,Description\naes_ns,aes,not endangered,\n');
    put(glottoDir, 'values.csv', 'ID,Language_ID,Parameter_ID,Value,Code_ID\nv1,stan1293,aes,1,aes_ns\n');
    put(glottoDir, 'languages.csv', 'ID,Name,Macroarea,Latitude,Longitude,ISO639P3code,Level,Countries,Family_ID\nindo1319,Indo-European,,,,,,,\ndial1234,English Dialect,Eurasia,52,0,eng,dialect,GB,indo1319\nstan1293,Standard English,Eurasia,51.5,-0.1,eng,language,GB;US,indo1319\n');
    put(cldrDir, 'codeMappings.json', JSON.stringify({ supplemental: { codeMappings: { NA: { _numeric: '516', _alpha3: 'NAM', _fips10: 'WA' }, TW: { _numeric: '158', _alpha3: 'TWN' }, XK: { _numeric: '983', _alpha3: 'XKK', _fips10: 'KV' }, USD: { _numeric: '840' } } } }));
    put(cldrDir, 'territoryInfo.json', JSON.stringify({ supplemental: { territoryInfo: { NA: { _population: '2500000', languagePopulation: { uz_Arab: { _populationPercent: '10', _officialStatus: 'official' }, iw: { _populationPercent: '5' }, cmn: { _populationPercent: '3' }, mol: { _populationPercent: '2' }, zzz: { _populationPercent: '1' } } }, TW: { _population: '23500000' }, XK: { _population: '1800000' } } } }));
    put(cldrDir, 'aliases.json', JSON.stringify({ supplemental: { metadata: { alias: { languageAlias: { iw: { _replacement: 'he', _reason: 'deprecated' }, cmn: { _replacement: 'zh', _reason: 'macrolanguage' }, mol: { _replacement: 'ro', _reason: 'overlong' } } } } } }));

    // World Bank fixture (with '..' missing GDP and 'WLD' aggregate to drop) and Joshua Project fixture
    // matching the real title banner, ROG3 FIPS-10 codes (TW/WA/KV), duplicate rows to sum, and footer.
    fs.writeFileSync(wbCsv, 'Country Name,Country Code,"Population, total [SP.POP.TOTL]","GDP (current US$) [NY.GDP.MKTP.CD]","GDP, PPP (current international $) [NY.GDP.MKTP.PP.CD]","GDP per capita (current US$) [NY.GDP.PCAP.CD]","GDP per capita, PPP (current international $) [NY.GDP.PCAP.PP.CD]"\nNamibia,NAM,2600000,..,12000,..,4600\nWorld,WLD,8000000000,1,2,3,4\n');
    fs.writeFileSync(
      jpCsv,
      [
        'Joshua Project People Group Data',
        '',
        'ROG3,ROL3,Population',
        'TW,cmn,100',
        'WA,eng,100',
        'WA,eng,250',
        'KV,ron,50',
        '',
        '"Joshua Project welcomes corrections / updates to this data."',
        'Email:,info@joshuaproject.net',
      ].join('\n'),
    );

    // Merged glottologue language metadata checks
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
    console.log('sources self-check OK');

  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
