import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { load, requireApi } from '../../../../../../server/request';
import { Card } from '../../../../../../ui/components';
import { DealBoard, ForecastTable, ReviewQueue } from '../../../../../../ui/pipeline-view';

export const metadata: Metadata = { title: 'ไปป์ไลน์ B2B' };

/**
 * The B2B pipeline at a glance (ACTION_PLAN §6 W10–W11): deals by stage with their totals, the
 * weighted forecast, and the outreach and proposals waiting for a person's approval.
 */
export default async function PipelinePage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const base = `/t/${tenantId}/brands/${brandId}/pipeline`;
  const api = await requireApi(base);
  const [deals, accounts, forecast, outreach, proposals] = await Promise.all([
    load(base, () => api.pipeline.listDeals(tenantId, brandId)),
    load(base, () => api.pipeline.listAccounts(tenantId, brandId)),
    load(base, () => api.pipeline.forecast(tenantId, brandId)),
    load(base, () => api.pipeline.listOutreach(tenantId, brandId, { status: 'pending_approval' })),
    load(base, () => api.pipeline.listProposals(tenantId, brandId, { status: 'pending_approval' })),
  ]);
  const accountNames = new Map(accounts.map((account) => [account.id, account.name]));

  return (
    <div className="space-y-6">
      <Card title="รออนุมัติ">
        <ReviewQueue
          outreach={outreach}
          proposals={proposals}
          outreachHref={(id) => `${base}/outreach/${id}`}
          proposalHref={(id) => `${base}/proposals/${id}`}
        />
      </Card>
      <Card title="ดีลตามขั้น">
        <DealBoard
          deals={deals}
          accountNames={accountNames}
          dealHref={(id) => `${base}/deals/${id}`}
        />
      </Card>
      <Card title="พยากรณ์รายได้">
        <ForecastTable forecast={forecast} />
      </Card>
    </div>
  );
}
