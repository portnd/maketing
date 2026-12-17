import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { createContentAction } from '../../../../../../actions';
import { requireApi } from '../../../../../../../server/request';
import { ContentEditorForm } from '../../../../../../../ui/forms/content-forms';

export const metadata: Metadata = { title: 'เขียนโพสต์เอง' };

/** A post a person writes without Claude; ordering from Claude has no form (ADR 0058). */
export default async function WriteContentPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  await requireApi(`/t/${tenantId}/brands/${brandId}/content/write`);
  return (
    <div className="max-w-3xl space-y-6">
      <h2 className="text-3xl font-semibold">เขียนโพสต์เอง</h2>
      <ContentEditorForm
        action={createContentAction.bind(null, tenantId, brandId)}
        submitLabel="บันทึก"
      />
    </div>
  );
}
