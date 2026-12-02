import type { ApiClient } from '../api/client';
import { ApiProblem, problemMessage } from '../api/problem';
import { invalidForm, type FormState } from './form-state';
import { id, parseDecisionForm } from './inputs';
import type { Outcome } from './handlers';
import {
  parseAccountForm,
  parseAccountReviewForm,
  parseContactForm,
  parseDealForm,
  parseIcpForm,
  parseOutcomeForm,
  parseStageForm,
} from './pipeline-inputs';

/**
 * The work behind the pipeline's Server Actions (ADR 0036), free of Next.js so it is tested
 * directly. Every handler validates its ids too: a Server Action is a public POST endpoint.
 */

const BAD_REFERENCE: Outcome = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

const UNREACHABLE = 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';

function ids(...values: readonly unknown[]): readonly string[] | undefined {
  const parsed: string[] = [];
  for (const value of values) {
    const result = id.safeParse(value);
    if (!result.success) return undefined;
    parsed.push(result.data);
  }
  return parsed;
}

export function pipelinePath(tenantId: string, brandId: string, rest = ''): string {
  return `/t/${tenantId}/brands/${brandId}/pipeline${rest}`;
}

/**
 * Runs the call; API refusals become their Thai message, with a clearer one for a conflict
 * when the action knows what a conflict means there.
 */
async function run(
  call: () => Promise<void>,
  success: string,
  conflict?: string,
): Promise<FormState> {
  try {
    await call();
    return { status: 'success', message: success };
  } catch (error) {
    if (error instanceof ApiProblem) {
      const message =
        error.code === 'CONFLICT' && conflict !== undefined ? conflict : problemMessage(error);
      return { status: 'error', message };
    }
    return { status: 'error', message: UNREACHABLE };
  }
}

export async function saveIcp(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = parseIcpForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const { notes, ...rest } = input.data;
  const state = await run(async () => {
    await api.pipeline.saveSettings(tenantId, brandId, {
      ...rest,
      ...(notes === undefined ? {} : { notes }),
    });
  }, 'บันทึก ICP และโอกาสปิดการขายแล้ว');
  return { state, revalidate: pipelinePath(tenantId, brandId) };
}

export async function createAccount(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = parseAccountForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const { name, source, website, industry, sizeBand, region, sourceNote } = input.data;
  const account = {
    name,
    source,
    ...(website === undefined ? {} : { website }),
    ...(industry === undefined ? {} : { industry }),
    ...(sizeBand === undefined ? {} : { sizeBand }),
    ...(region === undefined ? {} : { region }),
    ...(sourceNote === undefined ? {} : { sourceNote }),
  };
  const state = await run(
    async () => {
      await api.pipeline.createAccount(tenantId, brandId, account);
    },
    `เพิ่มองค์กร "${name}" แล้ว`,
    'มีองค์กรชื่อนี้อยู่แล้ว',
  );
  return { state, revalidate: pipelinePath(tenantId, brandId, '/accounts') };
}

export async function reviewAccount(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawAccountId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawAccountId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', accountId = ''] = checked;
  const input = parseAccountReviewForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await run(async () => {
    await api.pipeline.updateAccount(tenantId, brandId, accountId, {
      status: input.data.status,
      fit: { score: input.data.fitScore, reason: input.data.fitReason },
    });
  }, 'บันทึกสถานะองค์กรแล้ว');
  return { state, revalidate: pipelinePath(tenantId, brandId, `/accounts/${accountId}`) };
}

export async function addContact(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawAccountId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawAccountId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', accountId = ''] = checked;
  const input = parseContactForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const { fullName, source, role, email, phone, sourceNote } = input.data;
  const contact = {
    fullName,
    source,
    ...(role === undefined ? {} : { role }),
    ...(email === undefined ? {} : { email }),
    ...(phone === undefined ? {} : { phone }),
    ...(sourceNote === undefined ? {} : { sourceNote }),
  };
  const state = await run(
    async () => {
      await api.pipeline.addContact(tenantId, brandId, accountId, contact);
    },
    'เพิ่มผู้ติดต่อแล้ว',
    'มีผู้ติดต่ออีเมลนี้ในองค์กรนี้อยู่แล้ว',
  );
  return { state, revalidate: pipelinePath(tenantId, brandId, `/accounts/${accountId}`) };
}

export async function optOutContact(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawAccountId: unknown,
  rawContactId: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawAccountId, rawContactId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', accountId = '', contactId = ''] = checked;
  const state = await run(async () => {
    await api.pipeline.optOutContact(tenantId, brandId, contactId);
  }, 'บันทึกการขอเลิกรับการติดต่อแล้ว ระบบจะไม่ให้ร่าง อนุมัติ หรือส่งข้อความถึงบุคคลนี้อีก');
  return { state, revalidate: pipelinePath(tenantId, brandId, `/accounts/${accountId}`) };
}

export async function createDeal(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawAccountId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawAccountId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', accountId = ''] = checked;
  const input = parseDealForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const { value, offerText, expectedCloseDate, title } = input.data;
  const state = await run(async () => {
    await api.pipeline.createDeal(tenantId, brandId, {
      accountId,
      title,
      valueMinor: value,
      ...(offerText === undefined ? {} : { offerText }),
      ...(expectedCloseDate === undefined ? {} : { expectedCloseDate }),
    });
  }, `เปิดดีล "${title}" แล้ว`);
  return { state, revalidate: pipelinePath(tenantId, brandId, `/accounts/${accountId}`) };
}

export async function moveDealStage(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawDealId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawDealId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', dealId = ''] = checked;
  const input = parseStageForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const { stage, lostReason, lostNote } = input.data;
  const state = await run(
    async () => {
      await api.pipeline.moveDealStage(tenantId, brandId, dealId, {
        stage,
        ...(lostReason === undefined ? {} : { lostReason }),
        ...(lostNote === undefined ? {} : { lostNote }),
      });
    },
    'ย้ายขั้นของดีลแล้ว',
    'ย้ายไปขั้นนี้ไม่ได้ ดีลต้องผ่านขั้นส่งข้อเสนอก่อนปิดการขาย และดีลที่ปิดแล้วเปลี่ยนไม่ได้',
  );
  return { state, revalidate: pipelinePath(tenantId, brandId, `/deals/${dealId}`) };
}

type ReviewKind = 'outreach' | 'proposals';

const REVIEW = {
  outreach: {
    submit: (api: ApiClient) => api.pipeline.submitOutreach,
    decide: (api: ApiClient) => api.pipeline.decideOutreach,
    sent: (api: ApiClient) => api.pipeline.markOutreachSent,
    blocked: 'ทำรายการนี้ไม่ได้: ผู้ติดต่อขอเลิกรับการติดต่อแล้ว หรือรายการถูกดำเนินการไปแล้ว กรุณารีเฟรช',
  },
  proposals: {
    submit: (api: ApiClient) => api.pipeline.submitProposal,
    decide: (api: ApiClient) => api.pipeline.decideProposal,
    sent: (api: ApiClient) => api.pipeline.markProposalSent,
    blocked: 'ทำรายการนี้ไม่ได้: ข้อเสนอหมดอายุแล้ว หรือรายการถูกดำเนินการไปแล้ว กรุณารีเฟรช',
  },
} as const;

/** Submit for approval, approve or reject, or mark sent: one handler per step, both kinds. */
export async function submitForApproval(
  api: ApiClient,
  kind: ReviewKind,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawItemId: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawItemId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', itemId = ''] = checked;
  const state = await run(
    async () => {
      await REVIEW[kind].submit(api)(tenantId, brandId, itemId);
    },
    'ส่งให้ผู้มีสิทธิ์อนุมัติแล้ว',
    REVIEW[kind].blocked,
  );
  return { state, revalidate: pipelinePath(tenantId, brandId, `/${kind}/${itemId}`) };
}

export async function decideReview(
  api: ApiClient,
  kind: ReviewKind,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawItemId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawItemId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', itemId = ''] = checked;
  const input = parseDecisionForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const { decision, note } = input.data;
  const state = await run(
    async () => {
      await REVIEW[kind].decide(api)(tenantId, brandId, itemId, {
        decision,
        ...(note === undefined ? {} : { note }),
      });
    },
    decision === 'approve' ? 'อนุมัติแล้ว คนในทีมส่งเองได้เลย แล้วกด "บันทึกว่าส่งแล้ว"' : 'ไม่อนุมัติแล้ว',
    REVIEW[kind].blocked,
  );
  return { state, revalidate: pipelinePath(tenantId, brandId, `/${kind}/${itemId}`) };
}

export async function markSent(
  api: ApiClient,
  kind: ReviewKind,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawItemId: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawItemId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', itemId = ''] = checked;
  const state = await run(
    async () => {
      await REVIEW[kind].sent(api)(tenantId, brandId, itemId);
    },
    'บันทึกว่าส่งแล้ว',
    REVIEW[kind].blocked,
  );
  return { state, revalidate: pipelinePath(tenantId, brandId, `/${kind}/${itemId}`) };
}

export async function recordProposalOutcome(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawProposalId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawProposalId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', proposalId = ''] = checked;
  const input = parseOutcomeForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await run(
    async () => {
      await api.pipeline.recordProposalOutcome(tenantId, brandId, proposalId, input.data.outcome);
    },
    input.data.outcome === 'accepted' ? 'บันทึกว่าลูกค้าตอบรับแล้ว' : 'บันทึกว่าลูกค้าปฏิเสธแล้ว',
  );
  return { state, revalidate: pipelinePath(tenantId, brandId, `/proposals/${proposalId}`) };
}
