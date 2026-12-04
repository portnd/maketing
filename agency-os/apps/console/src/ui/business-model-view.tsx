import type { ReactNode } from 'react';
import type { Brand } from '../server/api/client';
import { Badge } from './components';
import { businessModelLabel, claimPackLabel } from './labels';

/**
 * How a brand sells and the claim packs that apply (ADR 0049). A brand without a business model
 * says so: it runs on the legacy wellness playbook until someone sets it.
 */
export function BusinessModelSummary({
  brand,
}: {
  readonly brand: Pick<Brand, 'businessModel' | 'claimPacks'>;
}): ReactNode {
  return (
    <dl className="space-y-2 text-sm">
      <div>
        <dt className="text-slate-500">รูปแบบธุรกิจ</dt>
        <dd className="font-medium text-slate-900">{businessModelLabel(brand.businessModel)}</dd>
      </div>
      <div>
        <dt className="text-slate-500">หมวดคำกล่าวอ้างที่ต้องระวัง</dt>
        <dd className="mt-1 flex flex-wrap gap-2">
          {brand.claimPacks.length === 0 ? (
            <span className="text-slate-700">
              {brand.businessModel === null ? 'สุขภาพและเวลเนส (ค่าเดิม)' : 'ไม่มีกฎเฉพาะ'}
            </span>
          ) : (
            brand.claimPacks.map((pack) => (
              <Badge key={pack} tone="info">
                {claimPackLabel(pack)}
              </Badge>
            ))
          )}
        </dd>
      </div>
    </dl>
  );
}

/** A short badge for lists and headers: the business model, or that none is set yet. */
export function BusinessModelBadge({
  brand,
}: {
  readonly brand: Pick<Brand, 'businessModel'>;
}): ReactNode {
  return brand.businessModel === null ? (
    <Badge tone="warning">ยังไม่ได้ระบุรูปแบบธุรกิจ</Badge>
  ) : (
    <Badge tone="neutral">{businessModelLabel(brand.businessModel)}</Badge>
  );
}
