import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { createAccountAction } from '../../../../../../actions';
import { load, requireApi } from '../../../../../../../server/request';
import { Card } from '../../../../../../../ui/components';
import { AccountForm } from '../../../../../../../ui/forms/pipeline-forms';
import { AccountTable } from '../../../../../../../ui/pipeline-view';

export const metadata: Metadata = { title: 'องค์กรเป้าหมาย' };

/** Organisations the brand sells to, each with where the record came from. */
export default async function AccountsPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const base = `/t/${tenantId}/brands/${brandId}/pipeline`;
  const here = `${base}/accounts`;
  const api = await requireApi(here);
  const accounts = await load(here, () => api.pipeline.listAccounts(tenantId, brandId));

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="lg:col-span-3">
        <Card title="องค์กร">
          <AccountTable accounts={accounts} accountHref={(id) => `${here}/${id}`} />
        </Card>
      </div>
      <div className="lg:col-span-2">
        <Card title="เพิ่มองค์กร">
          <AccountForm action={createAccountAction.bind(null, tenantId, brandId)} />
        </Card>
      </div>
    </div>
  );
}
