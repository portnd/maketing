import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { setMediaKillSwitchAction, updateMediaGuardrailsAction } from '../../../../../actions';
import { parseWindowQuery } from '../../../../../../server/actions/media-inputs';
import { load, requireApi } from '../../../../../../server/request';
import { buttonClass, Card } from '../../../../../../ui/components';
import {
  GuardrailsForm,
  KillSwitchForm,
  type CampaignChoice,
} from '../../../../../../ui/forms/media-forms';
import { KillSwitchStatus, PerformanceTable, ProposalList } from '../../../../../../ui/media-view';

export const metadata: Metadata = { title: 'โฆษณา' };

/**
 * Media Engine L1 (ADR 0042): proposals only. The campaign performance view, the kill switch, the
 * budget proposals a person approves and then applies by hand in Ads Manager, and the guardrails
 * every proposal must stay within. Nothing on this page changes anything at Meta.
 */
export default async function MediaPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const windowDays = parseWindowQuery(await searchParams);
  const base = `/t/${tenantId}/brands/${brandId}/media`;
  const here = windowDays === 7 ? base : `${base}?window=28`;
  const api = await requireApi(here);
  const [performance, guardrails, proposals] = await Promise.all([
    load(here, () => api.media.performance(tenantId, brandId, windowDays)),
    load(here, () => api.media.getGuardrails(tenantId, brandId)),
    load(here, () => api.media.listProposals(tenantId, brandId)),
  ]);
  const seen = new Set(performance.campaigns.map((campaign) => campaign.campaignId));
  const campaigns: CampaignChoice[] = [
    ...new Map(
      performance.campaigns.map((campaign) => [campaign.campaignId, campaign] as const),
    ).values(),
    ...guardrails.allowedCampaignIds
      .filter((id) => !seen.has(id))
      .map((id) => ({ campaignId: id, campaignName: 'ไม่มีข้อมูลในช่วงนี้' })),
  ];

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-slate-600">
        ระดับ L1: ระบบเสนอการปรับงบจากตัวเลขจริง คนอนุมัติ แล้วคนเข้าไปปรับใน Meta Ads Manager เอง
        ระบบไม่ได้แก้ไขโฆษณาใด ๆ ให้ ข้อเสนอทุกฉบับต้องอยู่ในขอบเขตด้านล่าง
      </p>

      <Card title="สวิตช์หยุดโฆษณา">
        <div className="space-y-3">
          <KillSwitchStatus killSwitch={guardrails.killSwitch} />
          <KillSwitchForm
            action={setMediaKillSwitchAction.bind(null, tenantId, brandId)}
            killSwitch={guardrails.killSwitch}
          />
        </div>
      </Card>

      <Card title={`ผลลัพธ์แคมเปญ ${String(windowDays)} วันล่าสุด`}>
        <nav aria-label="เลือกช่วงเวลา" className="mb-4 flex flex-wrap gap-2">
          <Link href={base} className={buttonClass(windowDays === 7 ? 'primary' : 'secondary')}>
            7 วัน
          </Link>
          <Link
            href={`${base}?window=28`}
            className={buttonClass(windowDays === 28 ? 'primary' : 'secondary')}
          >
            28 วัน
          </Link>
        </nav>
        <PerformanceTable view={performance} />
      </Card>

      <Card title="ข้อเสนอปรับงบ">
        <ProposalList
          proposals={proposals.items}
          proposalHref={(id) => `${base}/proposals/${id}`}
        />
      </Card>

      <Card title="ขอบเขตการใช้งบ">
        {guardrails.configured ? null : (
          <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
            ยังไม่ได้ตั้งขอบเขต ระบบจะไม่รับข้อเสนอปรับงบจนกว่าจะบันทึก
          </p>
        )}
        <GuardrailsForm
          action={updateMediaGuardrailsAction.bind(null, tenantId, brandId)}
          guardrails={guardrails}
          campaigns={campaigns}
        />
      </Card>
    </div>
  );
}
