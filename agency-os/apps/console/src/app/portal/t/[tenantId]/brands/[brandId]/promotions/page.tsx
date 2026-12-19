import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  addPortalPromotionAction,
  switchPortalPromotionAction,
} from '../../../../../../portal-actions';
import { portalAccess } from '../../../../../../../server/portal/access';
import { promotionsPath } from '../../../../../../../server/portal/promotions';
import { load, membershipOf, requireApi } from '../../../../../../../server/request';
import { mediaFolder } from '../../../../../../../ui/content-media';
import { PromotionForm } from '../../../../../../../ui/forms/promotion-form';
import { listLight } from '../../../../../../../ui/piece-page';
import { PromotionsView } from '../../../../../../../ui/promotions-view';
import { RoomLight } from '../../../../../../../ui/room-light';

export const metadata: Metadata = { title: 'โปรโมชั่น' };

/**
 * The shop's offers (ADR 0058): what runs now, what is coming and what is over. The shop adds its
 * own and switches off what it no longer runs, so the team only ever writes about live offers.
 */
export default async function PortalPromotionsPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = promotionsPath(tenantId, brandId);
  const access = portalAccess(await membershipOf(tenantId));
  if (!access.seePromotions) notFound();
  const api = await requireApi(here);
  const [promotions, pieces] = await load(here, () =>
    Promise.all([api.listPromotions(tenantId, brandId), api.listContent(tenantId, brandId)]),
  );

  return (
    <div className="space-y-10">
      <RoomLight light={listLight(pieces, mediaFolder(tenantId, brandId))} />
      <div className="space-y-5">
        <div>
          <h2 className="text-3xl font-semibold">โปรโมชั่น</h2>
          <p className="mt-1 text-muted">
            โปรที่ร้านใช้อยู่ ทีมงานจะพูดถึงเฉพาะโปรที่เปิดอยู่ โปรไหนเลิกแล้วกดปิดได้เลย
          </p>
        </div>
        {access.editPromotions ? (
          <PromotionForm
            action={addPortalPromotionAction.bind(
              null,
              tenantId,
              brandId,
              access.preview ? 'team' : 'client',
            )}
          />
        ) : null}
      </div>
      <PromotionsView
        promotions={promotions}
        {...(access.editPromotions && {
          switchFor: (promotion) => (active) =>
            switchPortalPromotionAction.bind(null, tenantId, brandId, promotion.id, active),
        })}
      />
    </div>
  );
}
