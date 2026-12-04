import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  captureGeoBaselineAction,
  clearResearchWaiverAction,
  decideResearchAction,
  reopenResearchAction,
  requestPerformanceRunAction,
  saveResearchScopeAction,
  sendOpportunityToContentAction,
  setResearchWaiverAction,
  submitResearchAction,
} from '../../../../../actions';
import { researchAccess } from '../../../../../../server/research/access';
import { load, membershipOf, requireApi } from '../../../../../../server/request';
import { Card } from '../../../../../../ui/components';
import { ActionButton } from '../../../../../../ui/forms/action-button';
import {
  IntakeForm,
  PerformanceRunForm,
  ResearchDecisionForm,
  ResearchReopenForm,
  WaiverForm,
} from '../../../../../../ui/forms/launch-forms';
import {
  BriefSummary,
  CollectorList,
  CompetitorBoardView,
  DossierChecks,
  GeoBoardView,
  KeywordTable,
  OpportunityTable,
  PerformanceView,
  ProgressList,
} from '../../../../../../ui/launch-view';
import { ProgramStatus } from '../../../../../../ui/research-view';

export const metadata: Metadata = { title: 'วิจัยแบรนด์' };

/**
 * Brand research (ADR 0047): one research program per brand, shared by the content, ads, B2B and
 * web engines. Its stage and gate, the scope and baseline, the research Claude recorded over MCP,
 * and the Research Dossier with its quality checks.
 */
export default async function ResearchPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/research`;
  const api = await requireApi(here);
  const access = researchAccess(await membershipOf(tenantId));
  const [view, dossier, keywords, competitors, opportunities, geo, performance] = await Promise.all(
    [
      load(here, () => api.research.getProgram(tenantId, brandId)),
      load(here, () => api.research.dossier(tenantId, brandId)),
      load(here, () => api.research.listKeywords(tenantId, brandId)),
      load(here, () => api.research.listCompetitors(tenantId, brandId)),
      load(here, () => api.research.listOpportunities(tenantId, brandId)),
      load(here, () => api.research.geo(tenantId, brandId)),
      load(here, () => api.research.performance(tenantId, brandId)),
    ],
  );
  const stage = view.program?.stage ?? 'collecting';
  const collecting = stage === 'collecting';

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-slate-600">
        งานวิจัยตลาดของแบรนด์ทำครั้งเดียวและใช้ร่วมกันทุก engine (คอนเทนต์ โฆษณา B2B และเว็บ) งานวิจัยทุกชิ้นมีแหล่งที่มา
        อ่านหน้าสาธารณะทีละหน้า ไม่เก็บข้อมูลส่วนบุคคล และไม่แบ่งกลุ่มตามภาวะสุขภาพ ส่งขออนุมัติได้เมื่อ Research Dossier
        ผ่านด่านคุณภาพทุกข้อ
      </p>

      <Card title="ขั้นและด่านอนุมัติ">
        <ProgramStatus
          view={view}
          decide={
            access.manage ? (
              <ResearchDecisionForm action={decideResearchAction.bind(null, tenantId, brandId)} />
            ) : null
          }
        />
        {access.manage && collecting && view.program !== null ? (
          <div className="mt-4">
            <ActionButton
              action={submitResearchAction.bind(null, tenantId, brandId)}
              label="ส่ง Research Dossier ขออนุมัติ"
              pendingLabel="กำลังส่ง…"
            />
          </div>
        ) : null}
        {access.manage && stage === 'approved' ? (
          <div className="mt-4">
            <ResearchReopenForm action={reopenResearchAction.bind(null, tenantId, brandId)} />
          </div>
        ) : null}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="ความคืบหน้าสู่ด่านคุณภาพ">
          <ProgressList progress={view.progress} />
        </Card>
        <Card title="แหล่งข้อมูลอัตโนมัติ">
          <CollectorList collectors={view.collectors} />
        </Card>
      </div>

      <Card title="Research Dossier">
        <DossierChecks checks={dossier.checks} />
        <p className="mt-3 flex flex-wrap gap-4 text-sm">
          <Link href={`${here}/dossier`} className="underline">
            เปิดฉบับพิมพ์
          </Link>
          <a href={`${here}/dossier/export?format=md`} className="underline">
            ดาวน์โหลด Markdown
          </a>
          <a href={`${here}/dossier/export?format=csv`} className="underline">
            ดาวน์โหลด CSV
          </a>
        </p>
      </Card>

      <Card title="ขอบเขตงานวิจัย">
        <BriefSummary
          brief={view.scope}
          noun="ขอบเขตงานวิจัย"
          empty="ยังไม่มีขอบเขตงานวิจัย กรอกด้านล่าง หรือให้ Claude ร่างด้วยพรอมต์ research_market_and_audience"
        />
        {access.write && collecting ? (
          <div className="mt-4">
            <IntakeForm
              action={saveResearchScopeAction.bind(null, tenantId, brandId)}
              brief={view.scope}
              kind="scope"
            />
          </div>
        ) : null}
      </Card>

      <Card title="Keyword universe">
        <KeywordTable universe={keywords} />
      </Card>

      <Card title="คู่แข่งและช่องว่าง">
        <CompetitorBoardView board={competitors} />
      </Card>

      <Card title="หัวข้อคอนเทนต์">
        <OpportunityTable
          opportunities={opportunities}
          send={(opportunity) =>
            access.write ? (
              <ActionButton
                action={sendOpportunityToContentAction.bind(
                  null,
                  tenantId,
                  brandId,
                  opportunity.id,
                )}
                label="ส่งไปคอนเทนต์"
                pendingLabel="กำลังส่ง…"
              />
            ) : null
          }
        />
      </Card>

      <Card title="GEO baseline (คำตอบของผู้ช่วย AI)">
        <GeoBoardView
          geo={geo}
          capture={
            access.write && collecting ? (
              <ActionButton
                action={captureGeoBaselineAction.bind(null, tenantId, brandId)}
                label="บันทึกเป็น baseline"
                pendingLabel="กำลังบันทึก…"
              />
            ) : undefined
          }
        />
      </Card>

      <Card title="ความเร็วเว็บเดิม (PageSpeed / CrUX)">
        <PerformanceView board={performance} />
        {access.write && collecting ? (
          <div className="mt-4 space-y-4">
            <PerformanceRunForm
              action={requestPerformanceRunAction.bind(null, tenantId, brandId)}
            />
            {performance.waiver === null ? (
              <WaiverForm action={setResearchWaiverAction.bind(null, tenantId, brandId)} />
            ) : (
              <ActionButton
                action={clearResearchWaiverAction.bind(null, tenantId, brandId)}
                label="ยกเลิกการยกเว้น"
                pendingLabel="กำลังบันทึก…"
              />
            )}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
