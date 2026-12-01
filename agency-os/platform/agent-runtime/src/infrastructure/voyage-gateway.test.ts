/**
 * The Voyage adapter against a local HTTP server: verifies the exact request we send and how
 * responses, statuses and transport failures are mapped, without calling the real API.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EmbeddingGatewayRequest } from '../application/ports.js';
import { createVoyageGateway, mapVoyageStatus } from './voyage-gateway.js';

interface Captured {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: unknown;
}

let server: Server;
let baseUrl: string;
let captured: Captured[] = [];
let reply: { status: number; body: string; delayMs?: number } = { status: 200, body: '{}' };

// A fresh server for every test: a request a previous test abandoned (the timeout test) can
// otherwise reach a shared server late and be counted as the next test's request.
beforeEach(async () => {
  captured = [];
  reply = { status: 200, body: '{}' };
  server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => {
      raw += chunk.toString();
    });
    request.on('end', () => {
      captured.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: JSON.parse(raw) as unknown,
      });
      setTimeout(() => {
        response.writeHead(reply.status, {
          'content-type': 'application/json',
          connection: 'close',
        });
        response.end(reply.body);
      }, reply.delayMs ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
});

const request: EmbeddingGatewayRequest = {
  model: 'voyage-4',
  inputType: 'document',
  texts: ['first', 'second'],
};

const gateway = (timeoutMs?: number) =>
  createVoyageGateway({
    apiKey: 'test-key',
    baseUrl,
    ...(timeoutMs !== undefined && { timeoutMs }),
  });

const respond = (status: number, body: unknown, delayMs?: number) => {
  reply = {
    status,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...(delayMs !== undefined && { delayMs }),
  };
};

describe('createVoyageGateway', () => {
  it('sends the documented request without provider-side truncation', async () => {
    respond(200, {
      object: 'list',
      data: [
        { object: 'embedding', embedding: [1, 0], index: 0 },
        { object: 'embedding', embedding: [0, 1], index: 1 },
      ],
      model: 'voyage-4',
      usage: { total_tokens: 4 },
    });
    await gateway().embed(request);
    expect(captured).toHaveLength(1);
    expect(captured[0]?.method).toBe('POST');
    expect(captured[0]?.url).toBe('/v1/embeddings');
    expect(captured[0]?.headers.authorization).toBe('Bearer test-key');
    expect(captured[0]?.headers['content-type']).toBe('application/json');
    expect(captured[0]?.body).toEqual({
      input: ['first', 'second'],
      model: 'voyage-4',
      input_type: 'document',
      truncation: false,
      output_dtype: 'float',
    });
  });

  it('returns vectors in input order even when the provider reorders them', async () => {
    respond(200, {
      data: [
        { embedding: [0, 1], index: 1 },
        { embedding: [1, 0], index: 0 },
      ],
      usage: { total_tokens: 9 },
    });
    expect(await gateway().embed(request)).toEqual({
      ok: true,
      value: {
        vectors: [
          [1, 0],
          [0, 1],
        ],
        totalTokens: 9,
      },
    });
  });

  it.each([
    ['a missing vector', [{ embedding: [1], index: 0 }]],
    [
      'a duplicate index',
      [
        { embedding: [1], index: 0 },
        { embedding: [1], index: 0 },
      ],
    ],
    [
      'an out-of-range index',
      [
        { embedding: [1], index: 0 },
        { embedding: [1], index: 2 },
      ],
    ],
  ])('rejects a response with %s', async (_label, data) => {
    respond(200, { data, usage: { total_tokens: 1 } });
    const result = await gateway().embed(request);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'MODEL_OUTPUT_INVALID',
      details: { reason: 'index_mismatch' },
    });
  });

  it.each([
    ['not JSON', 'not json'],
    ['missing usage', { data: [] }],
    [
      'a non-numeric component',
      { data: [{ embedding: ['x'], index: 0 }], usage: { total_tokens: 1 } },
    ],
  ])('rejects a malformed body (%s)', async (_label, body) => {
    respond(200, body);
    const result = await gateway().embed(request);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'MODEL_OUTPUT_INVALID',
      details: { reason: 'malformed_response' },
    });
  });

  it('maps an error status without exposing the provider body', async () => {
    respond(401, { detail: 'Provided API key is invalid: test-key' });
    const result = await gateway().embed(request);
    expect(result.ok ? undefined : result.error.code).toBe('CONFIG_INVALID');
    expect(JSON.stringify(result.ok ? undefined : result.error.details)).not.toContain('test-key');
  });

  it('treats a timeout as a retryable dependency failure', async () => {
    respond(200, { data: [], usage: { total_tokens: 0 } }, 500);
    const result = await gateway(50).embed(request);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { dependency: 'voyage', retryable: true },
    });
  });

  it('treats an unreachable host as a retryable dependency failure', async () => {
    const unreachable = createVoyageGateway({
      apiKey: 'test-key',
      baseUrl: 'http://127.0.0.1:1/v1',
    });
    const result = await unreachable.embed(request);
    expect(result.ok ? undefined : result.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it('uses an injected fetch when given one', async () => {
    let called = '';
    const custom = createVoyageGateway({
      apiKey: 'k',
      fetch: (input) => {
        called = input instanceof Request ? input.url : input.toString();
        return Promise.resolve(Response.json({ data: [], usage: { total_tokens: 0 } }));
      },
    });
    await custom.embed({ ...request, texts: [] });
    expect(called).toBe('https://api.voyageai.com/v1/embeddings');
  });
});

describe('mapVoyageStatus', () => {
  it.each([
    [401, 'CONFIG_INVALID'],
    [403, 'CONFIG_INVALID'],
    [400, 'INTERNAL'],
    [404, 'INTERNAL'],
    [429, 'DEPENDENCY_UNAVAILABLE'],
    [500, 'DEPENDENCY_UNAVAILABLE'],
    [503, 'DEPENDENCY_UNAVAILABLE'],
  ])('maps %d to %s', (status, code) => {
    const error = mapVoyageStatus(status);
    expect(error.code).toBe(code);
    expect(error.details).toMatchObject({ dependency: 'voyage', status });
  });

  it('tells a rate limit apart from an outage', () => {
    expect(mapVoyageStatus(429).message).toBe('Embedding provider rate limit reached');
    expect(mapVoyageStatus(500).message).toBe('Embedding provider unavailable');
    expect(mapVoyageStatus(500).details?.['retryable']).toBe(true);
  });

  it('marks only transient statuses as retryable', () => {
    expect(mapVoyageStatus(429).details?.['retryable']).toBe(true);
    expect(mapVoyageStatus(400).details?.['retryable']).toBeUndefined();
  });
});
