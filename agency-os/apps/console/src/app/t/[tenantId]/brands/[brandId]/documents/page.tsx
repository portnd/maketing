import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { addDocumentAction, eraseDocumentAction } from '../../../../../../app/actions';
import { load, requireApi } from '../../../../../../server/request';
import { Badge, Card, EmptyState } from '../../../../../../ui/components';
import { formatDateTime, formatNumber } from '../../../../../../ui/format';
import { AddDocumentForm } from '../../../../../../ui/forms/add-document-form';
import { EraseDocumentForm } from '../../../../../../ui/forms/erase-document-form';
import { documentKindLabel, documentStatusLabel } from '../../../../../../ui/labels';

export const metadata: Metadata = { title: 'เอกสารของแบรนด์' };

const STATUS_TONE = { pending: 'info', embedded: 'success', failed: 'danger' } as const;

export default async function DocumentsPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/documents`;
  const api = await requireApi(here);
  const documents = await load(here, () => api.listDocuments(tenantId, brandId));

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="lg:col-span-3">
        <Card title="เอกสารใน Brand Brain">
          {documents.length === 0 ? (
            <EmptyState>ยังไม่มีเอกสาร เพิ่มเอกสารบริการ เว็บไซต์ หรือรีวิวลูกค้าได้ทางขวา</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {documents.map((document) => (
                <li key={document.id} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{document.title}</span>
                    <Badge tone={STATUS_TONE[document.status]}>
                      {documentStatusLabel(document.status)}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500">
                    {documentKindLabel(document.kind)} · {formatNumber(document.charCount)} ตัวอักษร ·{' '}
                    {formatNumber(document.chunkCount)} ส่วน · เพิ่มเมื่อ{' '}
                    {formatDateTime(document.createdAt)}
                  </p>
                  {document.status === 'failed' && document.failureReason !== undefined ? (
                    <p className="text-xs text-red-700">สาเหตุ: {document.failureReason}</p>
                  ) : null}
                  <EraseDocumentForm
                    documentId={document.id}
                    documentTitle={document.title}
                    action={eraseDocumentAction.bind(null, tenantId, brandId, document.id)}
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="lg:col-span-2">
        <Card title="เพิ่มเอกสาร">
          <AddDocumentForm action={addDocumentAction.bind(null, tenantId, brandId)} />
        </Card>
      </div>
    </div>
  );
}
