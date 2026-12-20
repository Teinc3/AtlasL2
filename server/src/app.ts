import Fastify from 'fastify';
import compress from '@fastify/compress';
import { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';

import { clientPlugin, dataStorePlugin, requestLoggerPlugin } from './plugins';
import { apiRoutes, metadataRoutes } from './routes';


export async function buildApp() {
  const app = Fastify({
    logger: true,
    disableRequestLogging: true,
  }).withTypeProvider<TypeBoxTypeProvider>();

  app.addHook('onRequest', async (request) => {
    if (request.url.startsWith('/static/geo/') || request.headers.range) {
      delete request.headers['accept-encoding']; // do not compress pmtiles
    }
  });

  await app.register(compress, { global: true });
  await app.register(dataStorePlugin);
  await app.register(requestLoggerPlugin);
  await app.register(metadataRoutes);
  await app.register(apiRoutes);
  await app.register(clientPlugin);
  return app;
}
