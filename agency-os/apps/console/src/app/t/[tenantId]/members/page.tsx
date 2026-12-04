import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { MembersContent } from '../../../_members/members-content';

export const metadata: Metadata = { title: 'สมาชิก' };

export default async function MembersPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string }>;
}): Promise<ReactNode> {
  const { tenantId } = await params;
  return <MembersContent tenantId={tenantId} path={`/t/${tenantId}/members`} />;
}
