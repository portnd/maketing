/**
 * The real Anthropic SDK against a local HTTP server: verifies the exact request
 * we send (model, fallbacks, effort, structured-output schema, beta header) and
 * how responses and errors are mapped — without calling the real API.
 */
import Anthropic from '@anthropic-ai/sdk';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { GatewayRequest } from '../application/ports.js';
import {
  createAnthropicGateway,
  createAnthropicGatewayFromOptions,
  mapAnthropicError,
  REFUSAL_FALLBACK_BETA,
} from './anthropic-gateway.js';

interface Captured {
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

let server: Server;
let baseURL: string;
let captured: Captured[] = [];
let reply: { status: number; body: unknown } = { status: 200, body: {} };

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => {
      raw += chunk.toString();
    });
    request.on('end', () => {
      captured.push({ headers: request.headers, body: JSON.parse(raw) as Record<string, unknown> });
      response.writeHead(reply.status, {
        'content-type': 'application/json',
        'request-id': 'req_test',
      });
      response.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseURL = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
});

beforeEach(() => {
  captured = [];
});

const gateway = () =>
  createAnthropicGateway(new Anthropic({ apiKey: 'test-key', baseURL, maxRetries: 0 }));

const request = (overrides: Partial<GatewayRequest> = {}): GatewayRequest => ({
  model: 'claude-opus-5-5',
  system: 'You write captions.',
  user: 'Write three options.',
  maxTokens: 4_000,
  effort: 'high',
  ...overrides,
});

const message = (overrides: Record<string, unknown> = {}) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [
    { type: 'text', text: 'Part one. ' },
    { type: 'text', text: 'Part two.' },
  ],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: {
    input_tokens: 120,
    output_tokens: 80,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_creation: null,
    iterations: null,
  },
  ...overrides,
});

describe('createAnthropicGateway — request shape', () => {
  it('sends model, prompt, effort and the refusal fallback on the beta endpoint', async () => {
    reply = { status: 200, body: message() };
    await gateway().generate(request());

    const sent = captured[0];
    expect(sent?.headers['anthropic-beta']).toContain(REFUSAL_FALLBACK_BETA);
    // SDK 1.x sends the API key as a bearer token.
    expect(sent?.headers.authorization).toBe('Bearer test-key');
    expect(sent?.body).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 4_000,
      system: 'You write captions.',
      messages: [{ role: 'user', content: 'Write three options.' }],
      fallbacks: 'default',
      output_config: { effort: 'high' },
    });
    // Thinking stays on the model's adaptive default (it cannot be disabled on Opus 5.5).
    expect(sent?.body).not.toHaveProperty('thinking');
    expect(sent?.body).not.toHaveProperty('tool_choice');
  });

  it('sends a JSON schema for structured output and returns the parsed value', async () => {
    reply = {
      status: 200,
      body: message({ content: [{ type: 'text', text: '{"options":["a","b"]}' }] }),
    };
    const result = await gateway().generate(
      request({ outputSchema: z.object({ options: z.array(z.string()) }) }),
    );

    const format = (
      captured[0]?.body['output_config'] as { format?: { type?: string; schema?: unknown } }
    ).format;
    expect(format?.type).toBe('json_schema');
    expect(JSON.stringify(format?.schema)).toContain('options');
    expect(result.ok && result.value.parsed).toEqual({ options: ['a', 'b'] });
  });

  it('returns JSON that breaks the schema as is, with its usage, for the runtime to reject', async () => {
    reply = {
      status: 200,
      body: message({ content: [{ type: 'text', text: '{"options":[1,2]}' }] }),
    };
    const result = await gateway().generate(
      request({ outputSchema: z.object({ options: z.array(z.string()) }) }),
    );
    expect(result.ok && result.value.parsed).toEqual({ options: [1, 2] });
    expect(result.ok && result.value.iterations[0]?.outputTokens).toBe(80);
  });

  it.each([
    ['text that is not JSON', [{ type: 'text', text: 'Sorry, here are captions: a, b' }]],
    ['no text block', []],
  ])('returns no parsed value for %s, still billing the call', async (_label, content) => {
    reply = { status: 200, body: message({ content }) };
    const result = await gateway().generate(
      request({ outputSchema: z.object({ options: z.array(z.string()) }) }),
    );
    expect(result.ok && result.value.parsed).toBeUndefined();
    expect(result.ok && result.value.iterations).toHaveLength(1);
  });

  it('does not parse plain text requests', async () => {
    reply = { status: 200, body: message({ content: [{ type: 'text', text: '{"a":1}' }] }) };
    const result = await gateway().generate(request());
    expect(result.ok && result.value.parsed).toBeUndefined();
    expect(result.ok && result.value.text).toBe('{"a":1}');
  });
});

describe('createAnthropicGateway — response mapping', () => {
  it('joins text blocks and maps usage to a single iteration when no breakdown is given', async () => {
    reply = { status: 200, body: message() };
    const result = await gateway().generate(request());
    expect(result).toEqual({
      ok: true,
      value: {
        stopReason: 'end_turn',
        text: 'Part one. Part two.',
        parsed: undefined,
        servedModel: 'claude-opus-5-5',
        iterations: [
          {
            model: 'claude-opus-5-5',
            inputTokens: 120,
            outputTokens: 80,
            cacheReadTokens: 0,
            cacheWrite5mTokens: 0,
            cacheWrite1hTokens: 0,
          },
        ],
      },
    });
  });

  it('bills each iteration — including a fallback model — separately, with cache TTL breakdowns', async () => {
    reply = {
      status: 200,
      body: message({
        model: 'claude-opus-4-8',
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_creation: null,
          iterations: [
            {
              type: 'message',
              model: 'claude-opus-5-5',
              input_tokens: 100,
              output_tokens: 5,
              cache_read_input_tokens: 40,
              cache_creation_input_tokens: 30,
              cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 },
            },
            {
              type: 'fallback_message',
              model: 'claude-opus-4-8',
              input_tokens: 100,
              output_tokens: 300,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
              cache_creation: null,
            },
            { type: 'compaction', input_tokens: 1, output_tokens: 1 },
          ],
        },
      }),
    };
    const result = await gateway().generate(request());
    expect(result.ok && result.value.servedModel).toBe('claude-opus-4-8');
    expect(result.ok && result.value.iterations).toEqual([
      {
        model: 'claude-opus-5-5',
        inputTokens: 100,
        outputTokens: 5,
        cacheReadTokens: 40,
        cacheWrite5mTokens: 10,
        cacheWrite1hTokens: 20,
      },
      {
        model: 'claude-opus-4-8',
        inputTokens: 100,
        outputTokens: 300,
        cacheReadTokens: 0,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
      },
    ]);
  });

  it('treats cache writes without a TTL breakdown as 5-minute writes and nulls as zero', async () => {
    reply = {
      status: 200,
      body: message({
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          cache_read_input_tokens: null,
          cache_creation_input_tokens: 64,
          cache_creation: null,
          iterations: [],
        },
      }),
    };
    const result = await gateway().generate(request());
    expect(result.ok && result.value.iterations[0]).toMatchObject({
      cacheReadTokens: 0,
      cacheWrite5mTokens: 64,
    });
  });

  it.each([
    ['refusal', 'refusal'],
    ['max_tokens', 'max_tokens'],
    ['some_future_reason', 'other'],
    [null, 'other'],
  ])('maps stop_reason %s to %s', async (stopReason, expected) => {
    reply = { status: 200, body: message({ stop_reason: stopReason }) };
    const result = await gateway().generate(request());
    expect(result.ok && result.value.stopReason).toBe(expected);
  });
});

describe('createAnthropicGateway — errors', () => {
  it.each([
    [401, 'CONFIG_INVALID'],
    [403, 'CONFIG_INVALID'],
    [400, 'INTERNAL'],
    [404, 'INTERNAL'],
    [429, 'DEPENDENCY_UNAVAILABLE'],
    [500, 'DEPENDENCY_UNAVAILABLE'],
    [529, 'DEPENDENCY_UNAVAILABLE'],
    [409, 'DEPENDENCY_UNAVAILABLE'],
  ])('maps HTTP %i to %s', async (status, code) => {
    reply = { status, body: { type: 'error', error: { type: 'api_error', message: 'x' } } };
    const result = await gateway().generate(request());
    expect(result.ok ? undefined : result.error.code).toBe(code);
  });

  it('says when the account has no credit, keeping only the error type', async () => {
    reply = {
      status: 400,
      body: {
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Your credit balance is too low to access the Anthropic API.',
        },
      },
    };
    const result = await gateway().generate(request());
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'INTERNAL',
      message: 'Model provider refused the request: the account has no credit left',
      details: { providerErrorType: 'invalid_request_error', billing: true },
    });
  });

  it('never copies the provider message of other bad requests', async () => {
    reply = {
      status: 400,
      body: {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'secret prompt text' },
      },
    };
    const result = await gateway().generate(request());
    const failure = result.ok ? undefined : result.error;
    expect(failure).toMatchObject({
      message: 'Model provider rejected the request shape',
      details: { providerErrorType: 'invalid_request_error' },
    });
    expect(JSON.stringify(failure?.details)).not.toContain('secret prompt text');
  });

  it('reports an unknown error type when the body has none', async () => {
    reply = { status: 404, body: {} };
    const result = await gateway().generate(request());
    expect(result.ok ? undefined : result.error.details).toEqual({ providerErrorType: 'unknown' });
  });

  it('maps a refused connection to DEPENDENCY_UNAVAILABLE', async () => {
    const offline = createAnthropicGateway(
      new Anthropic({ apiKey: 'k', baseURL: 'http://127.0.0.1:1', maxRetries: 0, timeout: 2_000 }),
    );
    const result = await offline.generate(request());
    expect(result.ok ? undefined : result.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it('maps anything that is not an SDK error to INTERNAL', () => {
    expect(mapAnthropicError(new TypeError('bug')).code).toBe('INTERNAL');
  });
});

describe('createAnthropicGatewayFromOptions', () => {
  it('builds a working gateway from configuration alone', async () => {
    reply = {
      status: 200,
      body: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 3, output_tokens: 1 },
      },
    };
    const gateway = createAnthropicGatewayFromOptions({
      apiKey: 'from-options',
      baseURL,
      maxRetries: 0,
    });
    const result = await gateway.generate({
      model: 'claude-haiku-5-5',
      system: 's',
      user: 'u',
      maxTokens: 10,
      effort: 'low',
    });
    expect(result.ok && result.value.text).toBe('ok');
    expect(captured.at(-1)?.headers.authorization).toBe('Bearer from-options');
  });
});
