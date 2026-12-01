import { describe, expect, it } from 'vitest';
import { createUnconfiguredModelGateway } from './unconfigured-model-gateway.js';

describe('createUnconfiguredModelGateway', () => {
  it('fails every call closed with CONFIG_INVALID naming the dependency', async () => {
    const result = await createUnconfiguredModelGateway().generate({
      model: 'claude-opus-5-5',
      system: 's',
      user: 'u',
      maxTokens: 10,
      effort: 'high',
    });
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'CONFIG_INVALID',
      details: { dependency: 'anthropic' },
    });
  });
});
