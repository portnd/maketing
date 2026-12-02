import type { UserId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applySettings,
  changedSettings,
  changeKillSwitch,
  isResumeReason,
  isStopReason,
  KILL_SWITCH_REASONS,
  MAX_ALLOWED_CAMPAIGNS,
  MAX_SPEND_CAPS,
  NEVER_USED_KILL_SWITCH,
  RESUME_REASONS,
  STOP_REASONS,
  UNCONFIGURED_GUARDRAILS,
  validateGuardrailSettings,
  type GuardrailSettingsInput,
} from './guardrails.js';

const PERSON = 'u-1' as UserId;
const NOW = new Date('2026-12-02T03:00:00Z');

const settings: GuardrailSettingsInput = {
  maxChangeBp: 3_000,
  proposalValidityDays: 7,
  spendCaps: [
    { currency: 'USD', dailyCapMinor: 5_000, monthlyCapMinor: 150_000 },
    { currency: 'THB', dailyCapMinor: 300_000, monthlyCapMinor: 9_000_000 },
  ],
  allowedCampaignIds: [' 222', '111', '222'],
};

describe('validateGuardrailSettings', () => {
  it('normalises: caps ordered by currency, campaign ids trimmed, unique and sorted', () => {
    expect(validateGuardrailSettings(settings)).toEqual({
      ok: true,
      value: {
        maxChangeBp: 3_000,
        proposalValidityDays: 7,
        spendCaps: [
          { currency: 'THB', dailyCapMinor: 300_000, monthlyCapMinor: 9_000_000 },
          { currency: 'USD', dailyCapMinor: 5_000, monthlyCapMinor: 150_000 },
        ],
        allowedCampaignIds: ['111', '222'],
      },
    });
  });

  it('accepts the edges', () => {
    expect(
      validateGuardrailSettings({
        maxChangeBp: 1,
        proposalValidityDays: 30,
        spendCaps: [{ currency: 'THB', dailyCapMinor: 1, monthlyCapMinor: 1 }],
        allowedCampaignIds: [],
      }).ok,
    ).toBe(true);
    expect(validateGuardrailSettings({ ...settings, maxChangeBp: 10_000 }).ok).toBe(true);
  });

  it.each([
    [{ maxChangeBp: 0 }, 'maxChangeBp'],
    [{ maxChangeBp: 10_001 }, 'maxChangeBp'],
    [{ maxChangeBp: 2.5 }, 'maxChangeBp'],
    [{ proposalValidityDays: 0 }, 'proposalValidityDays'],
    [{ proposalValidityDays: 31 }, 'proposalValidityDays'],
    [
      { spendCaps: [{ currency: 'thb', dailyCapMinor: 1, monthlyCapMinor: 1 }] },
      'spendCaps.0.currency',
    ],
    [
      {
        spendCaps: [
          { currency: 'THB', dailyCapMinor: 1, monthlyCapMinor: 1 },
          { currency: 'THB', dailyCapMinor: 2, monthlyCapMinor: 2 },
        ],
      },
      'spendCaps.1.currency',
    ],
    [
      { spendCaps: [{ currency: 'THB', dailyCapMinor: 0, monthlyCapMinor: 1 }] },
      'spendCaps.0.dailyCapMinor',
    ],
    [
      { spendCaps: [{ currency: 'THB', dailyCapMinor: 1.5, monthlyCapMinor: 10 }] },
      'spendCaps.0.dailyCapMinor',
    ],
    [
      { spendCaps: [{ currency: 'THB', dailyCapMinor: 100, monthlyCapMinor: 99 }] },
      'spendCaps.0.monthlyCapMinor',
    ],
    [
      {
        spendCaps: Array.from({ length: MAX_SPEND_CAPS + 1 }, (_, i) => ({
          currency: `A${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`,
          dailyCapMinor: 1,
          monthlyCapMinor: 1,
        })),
      },
      'spendCaps',
    ],
    [{ allowedCampaignIds: ['act_1'] }, 'allowedCampaignIds.0'],
    [{ allowedCampaignIds: ['1', ''] }, 'allowedCampaignIds.1'],
    [
      {
        allowedCampaignIds: Array.from({ length: MAX_ALLOWED_CAMPAIGNS + 1 }, (_, i) => String(i)),
      },
      'allowedCampaignIds',
    ],
  ] as const)('refuses %j at %s', (patch, field) => {
    expect(validateGuardrailSettings({ ...settings, ...patch })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('accepts exactly what it returns (idempotent)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 1, max: 30 }),
        fc.uniqueArray(fc.constantFrom('THB', 'USD', 'EUR', 'SGD'), { maxLength: 4 }),
        fc.array(fc.integer({ min: 0, max: 10 ** 12 }).map(String), { maxLength: 20 }),
        (maxChangeBp, days, currencies, campaigns) => {
          const first = validateGuardrailSettings({
            maxChangeBp,
            proposalValidityDays: days,
            spendCaps: currencies.map((currency) => ({
              currency,
              dailyCapMinor: 100,
              monthlyCapMinor: 3_000,
            })),
            allowedCampaignIds: campaigns,
          });
          expect(first.ok).toBe(true);
          if (!first.ok) return;
          expect(validateGuardrailSettings(first.value)).toEqual(first);
        },
      ),
    );
  });
});

describe('applySettings and changedSettings', () => {
  it('marks the guardrails configured, credited to the person, keeping the kill switch', () => {
    const valid = validateGuardrailSettings(settings);
    if (!valid.ok) throw valid.error;
    const stopped = {
      ...UNCONFIGURED_GUARDRAILS,
      killSwitch: {
        state: 'stopped' as const,
        reason: 'overspend' as const,
        changedBy: PERSON,
        changedAt: NOW,
      },
    };
    const applied = applySettings(stopped, valid.value, PERSON, NOW);
    expect(applied).toMatchObject({
      ...valid.value,
      configured: true,
      settingsUpdatedBy: PERSON,
      settingsUpdatedAt: NOW,
      killSwitch: stopped.killSwitch,
    });
  });

  it('lists the fields that differ', () => {
    const valid = validateGuardrailSettings(settings);
    if (!valid.ok) throw valid.error;
    expect(changedSettings(UNCONFIGURED_GUARDRAILS, valid.value)).toEqual([
      'spendCaps',
      'allowedCampaignIds',
    ]);
    const applied = applySettings(UNCONFIGURED_GUARDRAILS, valid.value, PERSON, NOW);
    expect(changedSettings(applied, valid.value)).toEqual([]);
    expect(changedSettings(applied, { ...valid.value, maxChangeBp: 2_000 })).toEqual([
      'maxChangeBp',
    ]);
  });
});

describe('kill switch', () => {
  it('stops with a stop reason, credited and timed', () => {
    expect(
      changeKillSwitch(
        NEVER_USED_KILL_SWITCH,
        { state: 'stopped', reason: 'overspend', by: PERSON },
        NOW,
      ),
    ).toEqual({
      ok: true,
      value: { state: 'stopped', reason: 'overspend', changedBy: PERSON, changedAt: NOW },
    });
  });

  it('resumes with a resume reason', () => {
    const stopped = {
      state: 'stopped' as const,
      reason: 'overspend' as const,
      changedBy: PERSON,
      changedAt: NOW,
    };
    expect(
      changeKillSwitch(stopped, { state: 'active', reason: 'issue_resolved', by: PERSON }, NOW),
    ).toMatchObject({ ok: true, value: { state: 'active', reason: 'issue_resolved' } });
  });

  it('refuses to flip to the state it is already in', () => {
    expect(
      changeKillSwitch(
        NEVER_USED_KILL_SWITCH,
        { state: 'active', reason: 'issue_resolved', by: PERSON },
        NOW,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'kill_switch_unchanged' } },
    });
  });

  it.each([
    ['stopped', 'issue_resolved'],
    ['stopped', 'because'],
    ['active', 'overspend'],
  ] as const)('refuses to go %s for the reason %s', (state, reason) => {
    const from =
      state === 'active'
        ? {
            state: 'stopped' as const,
            reason: 'overspend' as const,
            changedBy: PERSON,
            changedAt: NOW,
          }
        : NEVER_USED_KILL_SWITCH;
    expect(changeKillSwitch(from, { state, reason, by: PERSON }, NOW)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'reason' } },
    });
  });

  it('knows every reason exactly once, and which direction each fits', () => {
    expect(new Set(KILL_SWITCH_REASONS).size).toBe(KILL_SWITCH_REASONS.length);
    for (const reason of STOP_REASONS) expect(isStopReason(reason)).toBe(true);
    for (const reason of RESUME_REASONS) expect(isResumeReason(reason)).toBe(true);
    expect(isStopReason('issue_resolved')).toBe(false);
    expect(isResumeReason('overspend')).toBe(false);
  });
});
