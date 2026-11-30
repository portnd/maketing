/**
 * Model routing by task tier (ADR 0015). Engines ask for a tier, never a model
 * ID, so models can be upgraded in one place.
 *
 * Model IDs from the Claude API reference (cached 2026-11-03). Use them exactly
 * as written — never append date suffixes.
 */
export const MODEL_IDS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;
export type ModelId = (typeof MODEL_IDS)[number];

export const MODEL_TIERS = ['reasoning', 'standard', 'bulk'] as const;
/**
 * - `reasoning`: strategy, planning, hard judgement (Opus)
 * - `standard`: everyday agent work, copy, analysis (Sonnet)
 * - `bulk`: high-volume classification, tagging, extraction (Haiku)
 */
export type ModelTier = (typeof MODEL_TIERS)[number];

export type ModelRoutes = Readonly<Record<ModelTier, ModelId>>;

export const DEFAULT_ROUTES: ModelRoutes = {
  reasoning: 'claude-opus-5-5',
  standard: 'claude-sonnet-5-5',
  bulk: 'claude-haiku-5-5',
};

export function isModelId(value: string): value is ModelId {
  return (MODEL_IDS as readonly string[]).includes(value);
}

/** Thinking depth / token spend. The model's own default differs (Opus/Haiku: medium; Sonnet: high), so always send one explicitly. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];
