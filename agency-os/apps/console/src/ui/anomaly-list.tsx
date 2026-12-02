import type { ReactNode } from 'react';
import type { FormState } from '../server/actions/form-state';
import type { Anomaly } from '../server/api/client';
import { Badge } from './components';
import { formatAmount, formatChange, formatDate, formatDateTime } from './format';
import type { FormAction } from './forms/use-action-form';
import { ActionButton } from './forms/action-button';
import { anomalyStatusLabel, directionLabel, metricLabel, severityLabel } from './labels';

const SEVERITY_TONE = { info: 'info', warning: 'warning', critical: 'danger' } as const;

/** "ต่ำกว่าปกติ -100%", or without the percent when nothing was expected. */
function describeChange(anomaly: Anomaly): string {
  const direction = directionLabel(anomaly.direction);
  return anomaly.deviationPct === undefined
    ? direction
    : `${direction} ${formatChange(anomaly.deviationPct)}`;
}

/**
 * Days on which a metric broke from its usual weekday (ADR 0034 §2), newest first. Open ones get
 * an acknowledge button when `acknowledge` is given (the caller may manage analytics).
 */
export function AnomalyList({
  anomalies,
  acknowledge,
}: {
  readonly anomalies: readonly Anomaly[];
  readonly acknowledge?: (anomalyId: string) => FormAction<FormState>;
}): ReactNode {
  return (
    <ul className="divide-y divide-slate-100">
      {anomalies.map((anomaly) => (
        <li key={anomaly.id} className="space-y-1 py-3" aria-label={metricLabel(anomaly.metric)}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={SEVERITY_TONE[anomaly.severity]}>{severityLabel(anomaly.severity)}</Badge>
            <span className="font-medium">{metricLabel(anomaly.metric)}</span>
            <span className="text-sm text-slate-500">{formatDate(anomaly.date)}</span>
            {anomaly.status === 'acknowledged' ? (
              <Badge tone="neutral">{anomalyStatusLabel(anomaly.status)}</Badge>
            ) : null}
          </div>
          <p className="text-sm text-slate-700">
            {describeChange(anomaly)}: วันนั้น{' '}
            <strong>{formatAmount(anomaly.value, anomaly.currency)}</strong> ปกติราว{' '}
            {formatAmount(anomaly.expected, anomaly.currency)} (ค่ากลางของวันเดียวกันใน{' '}
            {anomaly.baselineSize} สัปดาห์ก่อน)
          </p>
          {anomaly.status === 'acknowledged' ? (
            <p className="text-xs text-slate-500">
              รับทราบเมื่อ {formatDateTime(anomaly.acknowledgedAt)}
            </p>
          ) : acknowledge === undefined ? null : (
            <ActionButton
              action={acknowledge(anomaly.id)}
              label="รับทราบ"
              pendingLabel="กำลังบันทึก…"
            />
          )}
        </li>
      ))}
    </ul>
  );
}
