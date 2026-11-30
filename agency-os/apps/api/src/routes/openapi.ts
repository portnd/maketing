import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { access } from '../http/access.js';

/** Serves the generated OpenAPI 3.1 document (the API contract). */
export const openApiRoutes: FastifyPluginCallbackZod = (app, _options, done) => {
  app.get('/openapi.json', { config: { access: access.public() }, schema: { hide: true } }, () =>
    app.swagger(),
  );
  done();
};
