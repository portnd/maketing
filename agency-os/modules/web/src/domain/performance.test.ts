import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { ResearchProgramId, PerformanceRunId } from './common.js';
import {
  checkWaiver,
  completeRun,
  failRun,
  rateVital,
  requestRun,
  type Measurement,
} from './performance.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const LATER = new Date('2026-12-03T03:01:00Z');
const run = requestRun({
  id: 'r-1' as PerformanceRunId,
  tenantId: 't-1' as TenantId,
  programId: 'p-1' as ResearchProgramId,
  url: 'https://brand.example/',
  strategy: 'mobile',
  requestedBy: { type: 'user', id: 'u-1' },
  now: NOW,
});

const measurement: Measurement = {
  keyMode: 'keyless',
  scores: { performance: 71, accessibility: 90, bestPractices: 100, seo: 92 },
  lab: { lcpMs: 3100, cls: 0.02, tbtMs: 250, fcpMs: 1400 },
  field: { source: 'psi_origin', lcpP75Ms: 2600, inpP75Ms: 180, clsP75: 0.05 },
  analysedAt: NOW,
};

describe('performance runs', () => {
  it('requests a run with nothing measured yet', () => {
    expect(run).toMatchObject({ status: 'requested', completedAt: null, measurement: null });
  });

  it('completes a requested run with its measurement, once', () => {
    const done = completeRun(run, measurement, LATER);
    expect(done).toMatchObject({
      ok: true,
      value: { status: 'succeeded', completedAt: LATER, measurement },
    });
    if (!done.ok) throw done.error;
    expect(completeRun(done.value, measurement, LATER)).toMatchObject({
      ok: false,
      error: { details: { reason: 'run_not_requested', status: 'succeeded' } },
    });
    expect(failRun(done.value, 'x', LATER).ok).toBe(false);
  });

  it('fails a run with a short code and replaces anything else with a generic one', () => {
    expect(failRun(run, 'rate_limited', LATER)).toMatchObject({
      ok: true,
      value: { status: 'failed', failureCode: 'rate_limited', completedAt: LATER },
    });
    expect(failRun(run, 'Lighthouse returned error: FAILED_DOCUMENT_REQUEST', LATER)).toMatchObject(
      { ok: true, value: { failureCode: 'measurement_failed' } },
    );
  });

  it('rates Core Web Vitals against the web.dev thresholds', () => {
    expect(rateVital('lcpMs', 2500)).toBe('good');
    expect(rateVital('lcpMs', 2501)).toBe('needs_improvement');
    expect(rateVital('lcpMs', 4001)).toBe('poor');
    expect(rateVital('inpMs', 200)).toBe('good');
    expect(rateVital('inpMs', 500)).toBe('needs_improvement');
    expect(rateVital('cls', 0.26)).toBe('poor');
  });

  it('takes a waiver reason of 10–500 characters', () => {
    expect(checkWaiver('  ยังไม่มีเว็บเดิม ลูกค้าเริ่มจากศูนย์ ')).toEqual({
      ok: true,
      value: 'ยังไม่มีเว็บเดิม ลูกค้าเริ่มจากศูนย์',
    });
    expect(checkWaiver('too short').ok).toBe(false);
    expect(checkWaiver('x'.repeat(501)).ok).toBe(false);
    expect(checkWaiver('   ').ok).toBe(false);
  });
});
