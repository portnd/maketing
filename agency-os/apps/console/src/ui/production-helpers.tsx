import type { ReactNode } from 'react';
import type { FormState } from '../server/actions/form-state';
import type { ProductionHelper } from '../server/api/content-production-client';
import { Badge } from './components';
import { formatDateTime } from './format';
import { ActionButton } from './forms/action-button';
import type { FormAction } from './forms/use-action-form';

/**
 * The computers connected to start Claude as soon as an order waits (ADR 0066): which is on, when
 * each last asked, and a button to disconnect one. One list for the whole workspace.
 */
export function HelperList({
  helpers,
  disconnect,
}: {
  readonly helpers: readonly ProductionHelper[];
  /** The action that disconnects one computer. */
  readonly disconnect: (helperId: string) => FormAction<FormState>;
}): ReactNode {
  if (helpers.length === 0) {
    return <p className="text-muted">ยังไม่ได้เชื่อมเครื่องไหน</p>;
  }
  return (
    <ul aria-label="เครื่องที่เชื่อมไว้" className="divide-y divide-line">
      {helpers.map((helper) => (
        <li key={helper.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 space-y-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-semibold break-words">{helper.name}</span>
              <Badge tone={helper.online ? 'success' : 'neutral'}>
                {helper.online ? 'เปิดอยู่' : 'ปิดอยู่'}
              </Badge>
            </p>
            <p className="text-sm text-muted">
              {helper.lastSeenAt === undefined
                ? 'ยังไม่เคยต่อเข้ามา'
                : `ต่อเข้ามาล่าสุด ${formatDateTime(helper.lastSeenAt)}`}
            </p>
          </div>
          <ActionButton
            action={disconnect(helper.id)}
            label="เลิกเชื่อม"
            pendingLabel="กำลังเลิกเชื่อม…"
            variant="secondary"
          />
        </li>
      ))}
    </ul>
  );
}
