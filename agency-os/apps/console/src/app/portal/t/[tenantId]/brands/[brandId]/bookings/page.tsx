import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  cancelPortalBookingAction,
  confirmPortalBookingAction,
} from '../../../../../../portal-actions';
import type { Booking } from '../../../../../../../server/api/client';
import { portalAccess, portalBrandPath } from '../../../../../../../server/portal/access';
import {
  latestFirst,
  nextDays,
  pastDays,
  soonestFirst,
} from '../../../../../../../server/portal/view';
import { load, membershipOf, requireApi } from '../../../../../../../server/request';
import { ActionButton } from '../../../../../../../ui/forms/action-button';
import { CancelBookingForm } from '../../../../../../../ui/forms/booking-forms';
import { BookingList, SectionCard, type BookingNames } from '../../../../../../../ui/portal-view';

export const metadata: Metadata = { title: 'การจอง' };

const WINDOW_DAYS = 30;

/**
 * Bookings of the next and the past 30 days, without customers' personal data. The client admin
 * (booking.write) may confirm a request that names its customer, or cancel; everyone else reads.
 */
export default async function PortalBookingsPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = portalBrandPath(tenantId, brandId, '/bookings');
  const access = portalAccess(await membershipOf(tenantId));
  if (!access.seeBookings) notFound();
  const api = await requireApi(here);
  const now = new Date();
  const [upcoming, recent, services, providers, areas] = await load(here, () =>
    Promise.all([
      api.listBookings(tenantId, brandId, nextDays(now, WINDOW_DAYS)),
      api.listBookings(tenantId, brandId, pastDays(now, WINDOW_DAYS)),
      api.listServices(tenantId, brandId),
      api.listProviders(tenantId, brandId),
      api.listAreas(tenantId, brandId),
    ]),
  );
  const names: BookingNames = {
    service: (id) => services.find((item) => item.id === id)?.name ?? '-',
    provider: (id) => providers.find((item) => item.id === id)?.displayName ?? '-',
    area: (id) => areas.find((item) => item.id === id)?.name ?? '-',
  };

  function Actions({ booking }: { readonly booking: Booking }): ReactNode {
    if (booking.status !== 'requested' && booking.status !== 'confirmed') return null;
    return (
      <div className="space-y-2">
        {booking.status !== 'requested' ? null : booking.customerId === undefined ? (
          <p className="text-xs text-slate-600">ทีมงานจะติดต่อลูกค้าเพื่อยืนยัน</p>
        ) : (
          <ActionButton
            action={confirmPortalBookingAction.bind(null, tenantId, brandId, booking.id)}
            label="ยืนยันการจอง"
            pendingLabel="กำลังยืนยัน…"
          />
        )}
        <CancelBookingForm
          action={cancelPortalBookingAction.bind(null, tenantId, brandId, booking.id)}
          idPrefix={`cancel-${booking.id}`}
        />
      </div>
    );
  }
  const actions = access.manageBookings
    ? (booking: Booking) => <Actions booking={booking} />
    : undefined;

  return (
    <div className="space-y-6">
      <SectionCard title={`${String(WINDOW_DAYS)} วันข้างหน้า`}>
        <BookingList
          bookings={soonestFirst(upcoming)}
          names={names}
          empty={`ไม่มีการจองใน ${String(WINDOW_DAYS)} วันข้างหน้า`}
          {...(actions === undefined ? {} : { actions })}
        />
      </SectionCard>
      <SectionCard title={`${String(WINDOW_DAYS)} วันที่ผ่านมา`}>
        <BookingList
          bookings={latestFirst(recent)}
          names={names}
          empty={`ไม่มีการจองใน ${String(WINDOW_DAYS)} วันที่ผ่านมา`}
        />
      </SectionCard>
    </div>
  );
}
