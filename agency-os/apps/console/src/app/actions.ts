'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { FormState } from '../server/actions/form-state';
import * as handlers from '../server/actions/handlers';
import { requireApi } from '../server/request';

/**
 * Server Actions: thin wrappers over `server/actions/handlers`, which validate every input (ids
 * included) and call the API with the signed-in user's token. Next.js rejects action POSTs
 * whose Origin is not this site (CSRF); the API authorizes each call.
 */

function finish(outcome: handlers.Outcome): FormState {
  if (outcome.revalidate !== undefined) revalidatePath(outcome.revalidate);
  if (outcome.redirectTo !== undefined) redirect(outcome.redirectTo);
  return outcome.state;
}

export async function createBrandAction(
  tenantId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(await handlers.createBrand(await requireApi('/'), tenantId, form));
}

export async function addDocumentAction(
  tenantId: string,
  brandId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(await handlers.addDocument(await requireApi('/'), tenantId, brandId, form));
}

export async function eraseDocumentAction(
  tenantId: string,
  brandId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await handlers.eraseDocument(await requireApi('/'), tenantId, brandId, documentId, form),
  );
}

export async function searchAction(
  tenantId: string,
  brandId: string,
  _previous: handlers.SearchState,
  form: FormData,
): Promise<handlers.SearchState> {
  return handlers.searchBrand(await requireApi('/'), tenantId, brandId, form);
}

export async function approveProfileAction(
  tenantId: string,
  brandId: string,
  version: number,
  _previous: FormState,
  _form: FormData,
): Promise<FormState> {
  return finish(await handlers.approveProfile(await requireApi('/'), tenantId, brandId, version));
}

export async function requestExtractionAction(
  tenantId: string,
  brandId: string,
  _previous: FormState,
  _form: FormData,
): Promise<FormState> {
  return finish(await handlers.requestProfileExtraction(await requireApi('/'), tenantId, brandId));
}

export async function decideApprovalAction(
  tenantId: string,
  approvalId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(await handlers.decideApproval(await requireApi('/'), tenantId, approvalId, form));
}

export async function addConnectionAction(
  tenantId: string,
  brandId: string,
  provider: 'search_console' | 'ga4' | 'meta_ads',
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await handlers.addConnection(await requireApi('/'), tenantId, brandId, provider, form),
  );
}

export async function setConnectionStatusAction(
  tenantId: string,
  brandId: string,
  connectionId: string,
  status: 'active' | 'paused',
  _previous: FormState,
  _form: FormData,
): Promise<FormState> {
  return finish(
    await handlers.setConnectionStatus(
      await requireApi('/'),
      tenantId,
      brandId,
      connectionId,
      status,
    ),
  );
}

export async function setRequirementStatusAction(
  tenantId: string,
  brandId: string,
  key: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await handlers.setRequirementStatus(await requireApi('/'), tenantId, brandId, key, form),
  );
}

export async function acknowledgeAnomalyAction(
  tenantId: string,
  brandId: string,
  anomalyId: string,
  _previous: FormState,
  _form: FormData,
): Promise<FormState> {
  return finish(
    await handlers.acknowledgeAnomaly(await requireApi('/'), tenantId, brandId, anomalyId),
  );
}
