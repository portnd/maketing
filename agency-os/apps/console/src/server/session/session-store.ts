import { createHash, randomBytes } from 'node:crypto';
import type { Clock } from '@agency-os/kernel';
import { z } from 'zod';

/** The tokens the console holds for a signed-in user. They never leave the server. */
export interface SessionTokens {
  readonly accessToken: string;
  /** Epoch milliseconds. */
  readonly accessTokenExpiresAt: number;
  readonly refreshToken: string | undefined;
  /** Kept only as `id_token_hint` for logout. */
  readonly idToken: string | undefined;
}

export interface Session extends SessionTokens {
  /** The user's subject (`sub`) at the identity provider. */
  readonly subject: string;
  /** Epoch milliseconds. */
  readonly createdAt: number;
  /** Epoch milliseconds of the last request that used the session. */
  readonly lastSeenAt: number;
}

/** The few key-value operations the session store needs (Valkey in every environment). */
export interface SessionKeyValue {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Sets only if the key is absent; true when this call set it. */
  setIfAbsent(key: string, value: string, ttlMilliseconds: number): Promise<boolean>;
  delete(key: string): Promise<void>;
}

export interface SessionStoreOptions {
  readonly idleSeconds: number;
  readonly absoluteSeconds: number;
  /** 32 random bytes, base64url. Injected in tests. */
  readonly newSessionId?: () => string;
}

/** A session id is 32 random bytes, base64url-encoded without padding. */
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;
/** Writes are skipped when the session was touched more recently than this. */
const TOUCH_INTERVAL_MS = 60_000;
const REFRESH_LOCK_MS = 10_000;

const storedSession = z.object({
  subject: z.string().min(1),
  accessToken: z.string().min(1),
  accessTokenExpiresAt: z.number().int(),
  refreshToken: z.string().min(1).optional(),
  idToken: z.string().min(1).optional(),
  createdAt: z.number().int(),
  lastSeenAt: z.number().int(),
});

function defaultSessionId(): string {
  return randomBytes(32).toString('base64url');
}

/** Valkey holds only a hash of the session id, so a copy of the store yields no usable cookie. */
function digest(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex');
}

function sessionKey(sessionId: string): string {
  return `console:session:${digest(sessionId)}`;
}

function lockKey(sessionId: string): string {
  return `console:session-lock:${digest(sessionId)}`;
}

function toStored(session: Session): string {
  return JSON.stringify({
    subject: session.subject,
    accessToken: session.accessToken,
    accessTokenExpiresAt: session.accessTokenExpiresAt,
    refreshToken: session.refreshToken,
    idToken: session.idToken,
    createdAt: session.createdAt,
    lastSeenAt: session.lastSeenAt,
  });
}

function parseStored(raw: string): Session | undefined {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const parsed = storedSession.safeParse(json);
  if (!parsed.success) return undefined;
  const { refreshToken, idToken, ...rest } = parsed.data;
  return { ...rest, refreshToken, idToken };
}

/**
 * Server-side sessions (ADR 0027 §3): an idle timeout and an absolute lifetime, a fresh id at
 * every sign-in, and immediate revocation by deleting the key.
 */
export class SessionStore {
  readonly #kv: SessionKeyValue;
  readonly #clock: Clock;
  readonly #idleMs: number;
  readonly #absoluteMs: number;
  readonly #newSessionId: () => string;

  constructor(kv: SessionKeyValue, clock: Clock, options: SessionStoreOptions) {
    this.#kv = kv;
    this.#clock = clock;
    this.#idleMs = options.idleSeconds * 1000;
    this.#absoluteMs = options.absoluteSeconds * 1000;
    this.#newSessionId = options.newSessionId ?? defaultSessionId;
  }

  /** Starts a session and returns its id (the cookie value). */
  async create(subject: string, tokens: SessionTokens): Promise<string> {
    const now = this.#clock.now().getTime();
    const sessionId = this.#newSessionId();
    await this.#write(sessionId, { ...tokens, subject, createdAt: now, lastSeenAt: now });
    return sessionId;
  }

  /**
   * The live session for an id, or undefined when the id is malformed, unknown, expired or its
   * stored data is unreadable. Reading counts as activity for the idle timeout.
   */
  async read(sessionId: string): Promise<Session | undefined> {
    const session = await this.#load(sessionId);
    if (session === undefined) return undefined;
    const now = this.#clock.now().getTime();
    if (now - session.lastSeenAt < TOUCH_INTERVAL_MS) return session;
    const touched = { ...session, lastSeenAt: now };
    await this.#write(sessionId, touched);
    return touched;
  }

  /** Replaces the tokens after a refresh; undefined when the session ended meanwhile. */
  async replaceTokens(sessionId: string, tokens: SessionTokens): Promise<Session | undefined> {
    const session = await this.#load(sessionId);
    if (session === undefined) return undefined;
    const updated: Session = {
      ...session,
      ...tokens,
      // A refresh response may omit tokens the provider did not rotate.
      refreshToken: tokens.refreshToken ?? session.refreshToken,
      idToken: tokens.idToken ?? session.idToken,
      lastSeenAt: this.#clock.now().getTime(),
    };
    await this.#write(sessionId, updated);
    return updated;
  }

  async destroy(sessionId: string): Promise<void> {
    if (!SESSION_ID.test(sessionId)) return;
    await this.#kv.delete(sessionKey(sessionId));
  }

  /** One refresh per session at a time; true when the caller holds the lock. */
  acquireRefreshLock(sessionId: string): Promise<boolean> {
    return this.#kv.setIfAbsent(lockKey(sessionId), '1', REFRESH_LOCK_MS);
  }

  async releaseRefreshLock(sessionId: string): Promise<void> {
    await this.#kv.delete(lockKey(sessionId));
  }

  async #load(sessionId: string): Promise<Session | undefined> {
    if (!SESSION_ID.test(sessionId)) return undefined;
    const raw = await this.#kv.get(sessionKey(sessionId));
    if (raw === undefined) return undefined;
    const session = parseStored(raw);
    const now = this.#clock.now().getTime();
    if (
      session === undefined ||
      now - session.lastSeenAt >= this.#idleMs ||
      now - session.createdAt >= this.#absoluteMs
    ) {
      await this.#kv.delete(sessionKey(sessionId));
      return undefined;
    }
    return session;
  }

  async #write(sessionId: string, session: Session): Promise<void> {
    const remainingAbsoluteMs = session.createdAt + this.#absoluteMs - session.lastSeenAt;
    const ttlMs = Math.min(this.#idleMs, remainingAbsoluteMs);
    await this.#kv.set(
      sessionKey(sessionId),
      toStored(session),
      Math.max(1, Math.ceil(ttlMs / 1000)),
    );
  }
}
