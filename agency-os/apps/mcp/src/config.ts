import {
  booleanFlag,
  logLevel,
  nodeEnvironment,
  port,
  positiveInteger,
  url,
} from '@agency-os/config';
import { z } from 'zod';

export const mcpConfigSchema = z
  .object({
    NODE_ENV: nodeEnvironment,
    LOG_LEVEL: logLevel.prefault('info'),
    SERVICE_VERSION: z.string().min(1).prefault('0.0.0'),
    HOST: z.string().min(1).prefault('0.0.0.0'),
    PORT: port.prefault('8090'),
    /** True behind the stage 0 Caddy, so rate limits key on the client address, not Caddy's. */
    TRUST_PROXY: booleanFlag.prefault('false'),
    /** Requests per client address per minute, before authentication (defence in depth). */
    RATE_LIMIT_PER_MINUTE: positiveInteger.prefault('120'),
    /** Where clients reach this server, e.g. https://mcp.agency.how.co.th (no trailing path). */
    PUBLIC_URL: url(['https:', 'http:']),
    /** Exact `iss` of the realm that issues access tokens (the OAuth authorization server). */
    OIDC_ISSUER: z.url({ protocol: /^https?$/ }),
    OIDC_JWKS_URL: url(['https:', 'http:']),
    /** Tokens must be for the API: every tool calls it with the caller's token. */
    OIDC_AUDIENCE: z.string().min(1).prefault('agency-os-api'),
    /** The Agency OS API, on the internal network. */
    API_URL: url(['https:', 'http:']),
  })
  .superRefine((config, context) => {
    if (config.NODE_ENV === 'production' && config.PUBLIC_URL.protocol !== 'https:') {
      context.addIssue({
        code: 'custom',
        path: ['PUBLIC_URL'],
        message: 'must be https in production',
      });
    }
  });

export type McpConfig = z.output<typeof mcpConfigSchema>;
