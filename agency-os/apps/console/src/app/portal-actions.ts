'use server';

import { revalidatePath } from 'next/cache';
import type { FormState } from '../server/actions/form-state';
import type { Outcome } from '../server/actions/handlers';
import * as media from '../server/actions/media-handlers';
import { portalBrandPath } from '../server/portal/access';
import * as portal from '../server/portal/handlers';
import { requireApi } from '../server/request';

/**
 * Client Portal Server Actions (ADR 0039): thin wrappers over `server/portal/handlers`, which
 * validate every input (ids included) and call the modules' own routes with the signed-in user's
 * token. Next.js rejects action POSTs from other origins (CSRF); the API authorizes each call.
 */

function finish(outcome: Outcome): FormState {
  if (outcome.revalidate !== undefined) revalidatePath(outcome.revalidate);
  return outcome.state;
}

export async function reviewPortalItemAction(
  kind: portal.ReviewKind,
  tenantId: string,
  brandId: string,
  itemId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await portal.reviewItem(await requireApi('/'), kind, tenantId, brandId, itemId, form),
  );
}

export async function confirmPortalBookingAction(
  tenantId: string,
  brandId: string,
  bookingId: string,
  _previous: FormState,
  _form: FormData,
): Promise<FormState> {
  return finish(await portal.confirmBooking(await requireApi('/'), tenantId, brandId, bookingId));
}

export async function cancelPortalBookingAction(
  tenantId: string,
  brandId: string,
  bookingId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await portal.cancelBooking(await requireApi('/'), tenantId, brandId, bookingId, form),
  );
}

/**
 * The ads kill switch on the portal home (ADR 0042): the same handler and in-page confirmation as
 * the console, refreshing the portal home. A record only: someone must also pause the campaigns
 * in Meta Ads Manager.
 */
export async function setPortalKillSwitchAction(
  tenantId: string,
  brandId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await media.setKillSwitch(await requireApi('/'), tenantId, brandId, form, (tenant, brand) =>
      portalBrandPath(tenant, brand),
    ),
  );
}
