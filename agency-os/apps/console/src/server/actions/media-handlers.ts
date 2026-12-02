import type { ApiClient } from '../api/client';
import { attempt, invalidForm } from './form-state';
import type { Outcome } from './handlers';
import { id } from './inputs';
import {
  parseAppliedForm,
  parseGuardrailsForm,
  parseKillSwitchForm,
  parseProposalDecisionForm,
} from './media-inputs';

/**
 * The work behind Media Engine L1's Server Actions (ADR 0042), free of Next.js so it is tested
 * directly. Every input, ids included, is validated: a Server Action is a public POST endpoint.
 * Nothing here touches an ad platform: the kill switch and an applied proposal are records of
 * what a person does in Ads Manager.
 */

const BAD_REFERENCE: Outcome = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

function ids(...values: readonly unknown[]): readonly string[] | undefined {
  const parsed: string[] = [];
  for (const value of values) {
    const result = id.safeParse(value);
    if (!result.success) return undefined;
    parsed.push(result.data);
  }
  return parsed;
}

export function mediaPath(tenantId: string, brandId: string, rest = ''): string {
  return `/t/${tenantId}/brands/${brandId}/media${rest}`;
}

/** Saves the guardrails: caps per currency, maximum change, validity and allowed campaigns. */
export async function updateGuardrails(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = parseGuardrailsForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    await api.media.updateGuardrails(tenantId, brandId, input.data);
  }, 'บันทึกขอบเขตการใช้งบแล้ว');
  return { state, revalidate: mediaPath(tenantId, brandId) };
}

/** What the kill switch's success message must say: v1 records the stop, it does not pause ads. */
export const STOPPED_MESSAGE =
  'บันทึกคำสั่งหยุดแล้ว ระบบจะไม่รับข้อเสนองบใหม่ ต้องหยุดแคมเปญใน Ads Manager ด้วยตัวเองด้วย';
export const RESUMED_MESSAGE = 'เปิดรับข้อเสนองบอีกครั้งแล้ว';

/**
 * Stops or resumes the brand's kill switch, after the in-page confirmation. The caller passes
 * where to refresh (the console's media page or the portal's home).
 */
export async function setKillSwitch(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
  refresh: (tenantId: string, brandId: string) => string = (tenantId, brandId) =>
    mediaPath(tenantId, brandId),
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = parseKillSwitchForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(
    async () => {
      await api.media.setKillSwitch(tenantId, brandId, input.data);
    },
    input.data.state === 'stopped' ? STOPPED_MESSAGE : RESUMED_MESSAGE,
  );
  return { state, revalidate: refresh(tenantId, brandId) };
}

/** Approves or rejects a pending budget proposal (rejecting needs a reason). */
export async function decideBudgetProposal(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawProposalId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawProposalId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', proposalId = ''] = checked;
  const input = parseProposalDecisionForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(
    async () => {
      await api.media.decideProposal(
        tenantId,
        brandId,
        proposalId,
        input.data.decision,
        input.data.note,
      );
    },
    input.data.decision === 'approve'
      ? 'อนุมัติแล้ว ปรับงบใน Ads Manager แล้วกลับมาบันทึกว่าปรับแล้ว'
      : 'บันทึกว่าไม่อนุมัติแล้ว',
  );
  return { state, revalidate: mediaPath(tenantId, brandId, `/proposals/${proposalId}`) };
}

/** Records that a person changed the budgets in Ads Manager, with what they changed. */
export async function markProposalApplied(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawProposalId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawProposalId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', proposalId = ''] = checked;
  const input = parseAppliedForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    await api.media.markApplied(tenantId, brandId, proposalId, input.data.note);
  }, 'บันทึกว่าปรับงบใน Ads Manager แล้ว');
  return { state, revalidate: mediaPath(tenantId, brandId, `/proposals/${proposalId}`) };
}
