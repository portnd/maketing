import { ok, type AppError } from '@agency-os/kernel';
import type {
  BaselineDto,
  MetricObservationDto,
  ProgressReportDto,
  ReportingPort,
} from '../src/ports.js';

export const BASELINE_1 = '00000000-0000-7000-8000-0000000000d1';
export const OBSERVATION_1 = '00000000-0000-7000-8000-0000000000d2';
const OWNER = '00000000-0000-7000-8000-0000000000a1';
const AT = '2026-12-01T03:00:00.000Z';

export const baselineDto = (): BaselineDto => ({
  id: BASELINE_1,
  marketingStart: '2026-11-01',
  windowDays: 28,
  window: { start: '2026-10-04', end: '2026-10-31' },
  status: 'current',
  capturedAt: AT,
  capturedBy: { type: 'user', id: OWNER },
  note: 'เริ่มทำโฆษณา 1 พ.ย.',
  metrics: [
    { metric: 'inquiries', currency: null, status: 'measured', value: 28, coveredDays: 28 },
    {
      metric: 'line_friends',
      currency: null,
      status: 'measured',
      value: 120,
      observedOn: '2026-10-31',
    },
    { metric: 'search_clicks', currency: null, status: 'not_tracked' },
  ],
});

export const observationDto = (): MetricObservationDto => ({
  id: OBSERVATION_1,
  metric: 'line_friends',
  from: '2026-11-29',
  to: '2026-11-29',
  value: 150,
  source: 'public_page',
  sourceUrl: 'https://page.line.me/progress',
  recordedBy: { type: 'user', id: OWNER },
  createdAt: AT,
  updatedAt: AT,
});

const summaryOf = ({ metrics: _metrics, ...summary }: BaselineDto) => summary;

export const progressReportDto = (): ProgressReportDto => {
  const summary = summaryOf(baselineDto());
  return {
    period: { kind: 'week', start: '2026-11-23', end: '2026-11-29', days: 7 },
    previousPeriod: { kind: 'week', start: '2026-11-16', end: '2026-11-22', days: 7 },
    through: '2026-11-29',
    inProgress: false,
    baseline: summary,
    weeksSinceStart: 4,
    rows: [
      {
        metric: 'inquiries',
        label: 'คนทักมาสอบถาม',
        area: 'sales',
        kind: 'flow',
        unit: 'count',
        direction: 'up',
        currency: null,
        current: { status: 'measured', value: 21, coveredDays: 7, perDay: 3 },
        previous: { status: 'not_tracked' },
        baseline: { status: 'measured', value: 28, coveredDays: 28, perDay: 1 },
        vsBaseline: { difference: 2, changePct: 200 },
        baselinePace: 7,
        comparedWith: 'baseline',
        verdict: 'improved',
      },
    ],
    untracked: ['search_clicks'],
    improved: ['inquiries'],
    declined: [],
  };
};

interface ReportingCall {
  method: keyof ReportingPort;
  args: unknown[];
}

/** A scripted reporting port that records its calls; `next` fails the next call once. */
export function fakeReporting(): ReportingPort & {
  calls: ReportingCall[];
  next: { ok: false; error: AppError } | undefined;
} {
  const port = {
    calls: [] as ReportingCall[],
    next: undefined as { ok: false; error: AppError } | undefined,
  };
  const answer = <T>(method: keyof ReportingPort, args: unknown[], value: T) => {
    port.calls.push({ method, args });
    const failure = port.next;
    port.next = undefined;
    return Promise.resolve(failure ?? ok(value));
  };
  const methods: ReportingPort = {
    getBaselines: (...args) =>
      answer('getBaselines', args, { current: baselineDto(), history: [summaryOf(baselineDto())] }),
    captureBaseline: (...args) => answer('captureBaseline', args, baselineDto()),
    recordObservation: (...args) =>
      answer('recordObservation', args, { observation: observationDto(), corrected: false }),
    listObservations: (...args) => answer('listObservations', args, [observationDto()]),
    progressReport: (...args) => answer('progressReport', args, progressReportDto()),
  };
  return Object.assign(port, methods);
}
