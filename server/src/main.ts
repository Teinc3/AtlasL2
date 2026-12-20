import path from 'node:path';
import { config } from 'dotenv';

import { buildApp } from './app';
import { resolveRepoRoot } from './utils';


config({ path: path.join(resolveRepoRoot(), '.env') });
const port = Number(process.env.API_SERVER_PORT ?? 8000);
const host = process.env.HOST ?? '0.0.0.0';

async function start() {
	const app = await buildApp();

	try {
		await app.listen({ port, host });
		app.log.info({
			countries: Object.keys(app.dataStore.countryMetadata).length,
			languages: Object.keys(app.dataStore.languageMetadata).length,
			combinedLanguages: Object.keys(app.dataStore.combinedData.languages).length,
			relationRoots: Object.keys(app.dataStore.relationMap).length,
		}, 'Data store loaded');
    
	} catch (error) {
		app.log.error(error);
		process.exit(1);
 	}
}


start();
