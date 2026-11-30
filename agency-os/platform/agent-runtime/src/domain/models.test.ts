import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTES, EFFORT_LEVELS, isModelId, MODEL_IDS, MODEL_TIERS } from './models.js';

describe('models', () => {
  it('routes each tier to the current model of its family (ADR 0015)', () => {
    expect(DEFAULT_ROUTES).toEqual({
      reasoning: 'claude-opus-5-5',
      standard: 'claude-sonnet-5-5',
      bulk: 'claude-haiku-5-5',
    });
    for (const tier of MODEL_TIERS) {
      expect(MODEL_IDS).toContain(DEFAULT_ROUTES[tier]);
    }
  });

  it.each(MODEL_IDS)('recognises %s', (id) => {
    expect(isModelId(id)).toBe(true);
  });

  it.each(['claude-opus-5-5-20260401', 'claude-opus-4-8', '', 'gpt-5'])('rejects %j', (id) => {
    expect(isModelId(id)).toBe(false);
  });

  it('lists effort levels from lowest to highest', () => {
    expect(EFFORT_LEVELS).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
  });
});
