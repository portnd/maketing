import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { createContentAction, orderContentAction } from '../../../../../../actions';
import { requireApi } from '../../../../../../../server/request';
import { ContentEditorForm } from '../../../../../../../ui/forms/content-forms';
import { OrderForm } from '../../../../../../../ui/forms/order-form';

export const metadata: Metadata = { title: 'สั่งผลิตชิ้นใหม่' };

/** Order a piece for the queue (ADR 0055), or write one by hand. */
export default async function NewContentPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  await requireApi(`/t/${tenantId}/brands/${brandId}/content/new`);
  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-3xl font-bold">สั่งผลิตชิ้นใหม่</h2>
        <p className="mt-1 max-w-prose text-slate-600">
          งานจะเข้าคิวผลิต แล้วบอก Claude ว่า “ทำงานในคิวของแบรนด์นี้” ได้เลย เสร็จแล้วจะมารอให้เราตรวจ
        </p>
      </div>
      <OrderForm action={orderContentAction.bind(null, tenantId, brandId)} />
      <details className="border-t border-slate-200 pt-4">
        <summary className="cursor-pointer py-2 font-semibold">เขียนโพสต์เองทีละช่อง</summary>
        <div className="mt-4 max-w-3xl">
          <ContentEditorForm
            action={createContentAction.bind(null, tenantId, brandId)}
            submitLabel="บันทึก"
          />
        </div>
      </details>
    </div>
  );
}
