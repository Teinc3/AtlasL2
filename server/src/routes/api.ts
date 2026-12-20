import fastifyPlugin from 'fastify-plugin';

import {
  ExploreRequestSchema, ExploreResponseSchema,
  GapRequestSchema, GapResponseSchema,
  ReachRequestSchema, ReachResponseSchema,
} from '@atlasl2/shared';
import { 
  buildExploreResponse, buildGapResponse, buildReachResponse
} from '../logic';

import type { ExploreRequest, GapRequest, ReachRequest } from '@atlasl2/shared';


export default fastifyPlugin(async (app) => {
  app.post('/api/0/explore', {
    schema: {
      body: ExploreRequestSchema,
      response: {
        200: ExploreResponseSchema,
      },
    },
  }, async (request) => {
    const { countries, languages } = request.body as ExploreRequest;
    return buildExploreResponse(app.dataStore, {
      countries: [...new Set(countries)],
      languages: languages ? [...new Set(languages)] : undefined,
    });
  });

  app.post('/api/0/reach', {
    schema: {
      body: ReachRequestSchema,
      response: {
        200: ReachResponseSchema,
      },
    },
  }, async (request) => {
    const body = request.body as ReachRequest;
    return buildReachResponse(app.dataStore, {
      ...body,
      languages: [...new Set(body.languages)],
      targets: [...new Set(body.targets)],
    });
  });

  app.post('/api/0/gap', {
    schema: {
      body: GapRequestSchema,
      response: {
        200: GapResponseSchema,
      },
    },
  }, async (request) => {
    const body = request.body as GapRequest;
    return buildGapResponse(app.dataStore, {
      ...body,
      currentLangs: [...new Set(body.currentLangs)],
      targets: [...new Set(body.targets)],
    });
  });
});
