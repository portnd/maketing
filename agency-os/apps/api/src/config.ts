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
import { bookingDataKeysSchema, bookingLookupKeySchema } from '@agency-os/booking';
import { mediaLinkKeySchema } from '@agency-os/content';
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

    /**
     * Booking customer data (ADR 0032 §5): AES-256-GCM data keys (`id:base64 32 bytes`,
     * comma-separated; old keys stay until rows are re-sealed), the one new data is sealed with,
     * and the HMAC key for phone / LINE ID lookup. The API seals and opens; nothing else holds
     * them. Without them customer routes fail closed. Required in production.
     */
    BOOKING_DATA_KEYS: bookingDataKeysSchema.optional(),
    BOOKING_DATA_ACTIVE_KEY_ID: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),
    BOOKING_LOOKUP_KEY: bookingLookupKeySchema.optional(),

    /**
     * Provisioning (ADR 0048): a login role in agency_provisioner, and Keycloak's
     * `agency-os-provisioner` service account (realm-management manage-users only). The three
     * required values go together; without them provisioning routes fail closed.
     */
    DATABASE_PROVISIONER_URL: secretUrl(['postgres:', 'postgresql:']).optional(),
    /** Keycloak's base URL as the API reaches it (internal network), not the public issuer. */
    KEYCLOAK_ADMIN_URL: url(['http:', 'https:']).optional(),
    KEYCLOAK_REALM: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .prefault('agency-os'),
    KEYCLOAK_PROVISIONER_CLIENT_ID: z
      .string()
      .regex(/^[A-Za-z0-9_.-]{1,255}$/)
      .prefault('agency-os-provisioner'),
    KEYCLOAK_PROVISIONER_CLIENT_SECRET: secretString.optional(),

    /**
     * The media library's private folder (ADR 0053 §2), a volume the worker also mounts. Without
     * it the media routes fail closed.
     */
    MEDIA_ROOT: z
      .string()
      .regex(/^\/[^\0]*$/, 'must be an absolute path')
      .max(4096)
      .optional(),
    /**
     * Signs the hour-long links Instagram fetches images from (ADR 0053 §4); the worker has the
     * same key. Without it no link opens.
     */
    MEDIA_LINK_KEY: mediaLinkKeySchema.optional(),
    /**
     * Where the outside world reaches this API. With MEDIA_LINK_KEY it lets a chat send files to a
     * signed address (ADR 0055); without it none is handed out.
     */
    PUBLIC_API_URL: url(['https:', 'http:']).optional(),
    /** Bytes one workspace may keep there; the disk is shared. */
    MEDIA_QUOTA_BYTES: positiveInteger.prefault('5368709120'),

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
    const bookingKeys = [
      config.BOOKING_DATA_KEYS,
      config.BOOKING_DATA_ACTIVE_KEY_ID,
      config.BOOKING_LOOKUP_KEY,
    ];
    if (
      bookingKeys.some((value) => value === undefined) !==
      bookingKeys.every((value) => value === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['BOOKING_DATA_KEYS'],
        message: 'BOOKING_DATA_KEYS, BOOKING_DATA_ACTIVE_KEY_ID and BOOKING_LOOKUP_KEY go together',
      });
    } else if (
      config.BOOKING_DATA_ACTIVE_KEY_ID !== undefined &&
      config.BOOKING_DATA_KEYS?.has(config.BOOKING_DATA_ACTIVE_KEY_ID) === false
    ) {
      context.addIssue({
        code: 'custom',
        path: ['BOOKING_DATA_ACTIVE_KEY_ID'],
        message: 'must be one of the ids in BOOKING_DATA_KEYS',
      });
    }
    const provisioning = [
      config.DATABASE_PROVISIONER_URL,
      config.KEYCLOAK_ADMIN_URL,
      config.KEYCLOAK_PROVISIONER_CLIENT_SECRET,
    ];
    if (
      provisioning.some((value) => value === undefined) !==
      provisioning.every((value) => value === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['DATABASE_PROVISIONER_URL'],
        message:
          'DATABASE_PROVISIONER_URL, KEYCLOAK_ADMIN_URL and KEYCLOAK_PROVISIONER_CLIENT_SECRET go together',
      });
    }
    if (config.NODE_ENV !== 'production') return;
    if (config.BOOKING_DATA_KEYS === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['BOOKING_DATA_KEYS'],
        message: 'required in production',
      });
    }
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
