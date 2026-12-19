import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { askForIdeasAction, cancelIdeasAction, orderIdeasAction } from '../../../../../../actions';
import { load, membershipOf, requireApi } from '../../../../../../../server/request';
import { Card, EmptyState } from '../../../../../../../ui/components';
import { formatDateTime } from '../../../../../../../ui/format';
import { ActionButton } from '../../../../../../../ui/forms/action-button';
import { IdeaPicker } from '../../../../../../../ui/forms/idea-picker';
import { isOpen, LearnedView, WorkStatus, workTitle } from '../../../../../../../ui/production';
import { profileGate, ProfileWaiting } from '../../../../../../../ui/profile-gate';

export const metadata: Metadata = { title: 'สั่งผลิตชิ้นใหม่' };

/**
 * Pick what to make (ADR 0062). Claude thinks up the ideas from the brand's results and the web,
 * for every customer group; a person only ticks the ones to make. There is nothing to fill in.
 */
export default async function NewContentPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const content = `/t/${tenantId}/brands/${brandId}/content`;
  const [api, { permissions }] = await Promise.all([
    requireApi(`${content}/new`),
    membershipOf(tenantId),
  ]);
  const [{ batch, research }, presence, profiles] = await load(`${content}/new`, () =>
    Promise.all([
      api.contentProduction.ideas(tenantId, brandId),
      api.contentProduction.presence(tenantId),
      api.listProfiles(tenantId, brandId),
    ]),
  );
  const mayWrite = permissions.includes('content.write');
  const left = (batch?.groups ?? []).flatMap((group) =>
    group.ideas.filter((idea) => idea.itemId === undefined),
  ).length;
  const thinking = isOpen(research);
  const ask = (
    <ActionButton
      action={askForIdeasAction.bind(null, tenantId, brandId)}
      label="คิดคอนเทนต์ใหม่"
      pendingLabel="กำลังส่ง…"
      variant={left === 0 ? 'primary' : 'secondary'}
    />
  );

  return (
    <div className="space-y-9">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl font-semibold">สั่งผลิตชิ้นใหม่</h2>
          {batch === null ? null : (
            <p className="text-muted">
              Claude คิดไว้เมื่อ {formatDateTime(batch.createdAt)}
              {left === 0 ? ' และสั่งทำครบแล้ว' : ` เหลือให้เลือก ${String(left)} ชิ้น`}
            </p>
          )}
        </div>
        {mayWrite && !thinking && batch !== null ? ask : null}
      </div>

      <ProfileWaiting
        gate={profileGate(profiles)}
        profiles={`/t/${tenantId}/brands/${brandId}/profiles`}
        mayApprove={permissions.includes('brand.profile.approve')}
      />

      {research !== null && (thinking || research.status === 'blocked') ? (
        <Card title={workTitle(research)}>
          <div className="space-y-4">
            <WorkStatus job={research} presence={presence} />
            {mayWrite && thinking ? (
              <ActionButton
                action={cancelIdeasAction.bind(null, tenantId, brandId)}
                label="ยกเลิก"
                pendingLabel="กำลังยกเลิก…"
                variant="secondary"
              />
            ) : null}
          </div>
        </Card>
      ) : null}

      {batch === null && !thinking ? (
        <div className="space-y-5 text-center">
          <EmptyState>
            ยังไม่มีคอนเทนต์ให้เลือก กดให้ Claude ดูผลโพสต์เก่า สำรวจตลาด แล้วคิดมาให้ครบทุกกลุ่มลูกค้า
          </EmptyState>
          {mayWrite ? ask : null}
        </div>
      ) : null}

      {batch === null ? null : (
        <>
          {mayWrite ? (
            <IdeaPicker
              key={batch.id}
              groups={batch.groups}
              base={content}
              action={orderIdeasAction.bind(null, tenantId, brandId)}
            />
          ) : null}
          <details className="border-t border-line">
            <summary className="cursor-pointer py-4 text-lg font-semibold">
              Claude ดูผลโพสต์เก่าแล้วเจออะไร
            </summary>
            <LearnedView learned={batch.learned} />
          </details>
        </>
      )}
    </div>
  );
}
