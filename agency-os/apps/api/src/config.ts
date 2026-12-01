import {
  booleanFlag,
  logLevel,
  nodeEnvironment,
  port,
  positiveInteger,
  secretString,
  secretUrl,
  url,
} from '@agency-os/config';
import { vaultPublicKeysSchema } from '@agency-os/vault';
import { z } from 'zod';

export const apiConfigSchema = z
  .object({
    NODE_ENV: nodeEnvironment,
    LOG_LEVEL: logLevel.prefault('info'),
    SERVICE_VERSION: z.string().min(1).prefault('0.0.0'),
    HOST: z.string().min(1).prefault('0.0.0.0'),
    PORT: port.prefault('8080'),
    /** Only behind a trusted load balancer (ALB/CloudFront) that sets X-Forwarded-For. */
    TRUST_PROXY: booleanFlag.prefault('false'),

    DATABASE_URL: secretUrl(['postgres:', 'postgresql:']),
    DATABASE_POOL_MAX: positiveInteger.prefault('10'),
    /** PEM bundle used to verify the database server certificate. Required in production. */
    DATABASE_TLS_CA: z.string().min(1).optional(),

    /** Exact `iss` value the IdP puts in access tokens. */
    OIDC_ISSUER: z.url({ protocol: /^https?$/ }),
    OIDC_AUDIENCE: z.string().min(1),
    OIDC_JWKS_URL: url(['https:', 'http:']),

    /** Query embeddings for Brand Brain search (ADR 0023). Required in production. */
    VOYAGE_API_KEY: secretString.optional(),

    /**
     * The vault's public keys (`id:base64 SPKI`, comma-separated) and the one new credentials are
     * sealed with. Only needed to connect sources with a token (Meta Ads); the API can seal but
     * never open (ADR 0028 §4).
     */
    VAULT_PUBLIC_KEYS: vaultPublicKeysSchema.optional(),
    VAULT_ACTIVE_KEY_ID: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),

    RATE_LIMIT_PER_MINUTE: positiveInteger.prefault('300'),
    /** Shared rate-limit store. Required (with TLS) in production. */
    VALKEY_URL: secretUrl(['redis:', 'rediss:']).optional(),
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: url(['http:', 'https:']).optional(),
  })
  .superRefine((config, context) => {
    if ((config.VAULT_PUBLIC_KEYS === undefined) !== (config.VAULT_ACTIVE_KEY_ID === undefined)) {
      context.addIssue({
        code: 'custom',
        path: ['VAULT_ACTIVE_KEY_ID'],
        message: 'VAULT_PUBLIC_KEYS and VAULT_ACTIVE_KEY_ID go together',
      });
    } else if (
      config.VAULT_ACTIVE_KEY_ID !== undefined &&
      config.VAULT_PUBLIC_KEYS?.has(config.VAULT_ACTIVE_KEY_ID) === false
    ) {
      context.addIssue({
        code: 'custom',
        path: ['VAULT_ACTIVE_KEY_ID'],
        message: 'must be one of the ids in VAULT_PUBLIC_KEYS',
      });
    }
    if (config.NODE_ENV !== 'production') return;
    if (config.DATABASE_TLS_CA === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['DATABASE_TLS_CA'],
        message: 'required in production',
      });
    }
    if (!config.OIDC_ISSUER.startsWith('https://')) {
      context.addIssue({
        code: 'custom',
        path: ['OIDC_ISSUER'],
        message: 'must use https in production',
      });
    }
    if (config.VALKEY_URL?.reveal().protocol !== 'rediss:') {
      context.addIssue({
        code: 'custom',
        path: ['VALKEY_URL'],
        message: 'a rediss:// (TLS) URL is required in production',
      });
    }
    if (config.VOYAGE_API_KEY === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['VOYAGE_API_KEY'],
        message: 'required in production',
      });
    }
    if (config.OIDC_JWKS_URL.protocol !== 'https:') {
      context.addIssue({
        code: 'custom',
        path: ['OIDC_JWKS_URL'],
        message: 'must use https in production',
      });
    }
  });

export type ApiConfig = z.output<typeof apiConfigSchema>;
