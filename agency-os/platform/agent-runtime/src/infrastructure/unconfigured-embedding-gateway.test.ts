import { describe, expect, it } from 'vitest';
import { createUnconfiguredEmbeddingGateway } from './unconfigured-embedding-gateway.js';

describe('createUnconfiguredEmbeddingGateway', () => {
  it('fails every call with CONFIG_INVALID', async () => {
    const result = await createUnconfiguredEmbeddingGateway().embed({
      model: 'voyage-4',
      inputType: 'query',
      texts: ['x'],
    });
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'CONFIG_INVALID',
      details: { dependency: 'voyage' },
    });
  });
});
