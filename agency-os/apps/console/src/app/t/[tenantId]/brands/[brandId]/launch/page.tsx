import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  approveLaunchIntakeAction,
  captureGeoBaselineAction,
  clearLaunchWaiverAction,
  decideLaunchGateAction,
  reopenLaunchAction,
  requestPerformanceRunAction,
  saveLaunchIntakeAction,
  sendOpportunityToContentAction,
  setLaunchWaiverAction,
  startLaunchStrategyAction,
  submitLaunchGateAction,
} from '../../../../../actions';
import { canDecide, launchAccess } from '../../../../../../server/launch/access';
import { load, membershipOf, requireApi } from '../../../../../../server/request';
import { Card, EmptyState } from '../../../../../../ui/components';
import { ActionButton } from '../../../../../../ui/forms/action-button';
import {
  GateDecisionForm,
  IntakeForm,
  PerformanceRunForm,
  ReopenForm,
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
  StageTimeline,
} from '../../../../../../ui/launch-view';

export const metadata: Metadata = { title: 'เปิดตัวเว็บ' };

/**
 * Website launch (ADR 0044): the launch project's stage and gates, the brief and its baseline,
 * the research Claude recorded over MCP, and the Research Dossier with its quality checks.
 */
export default async function LaunchPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/launch`;
  const api = await requireApi(here);
  const access = launchAccess(await membershipOf(tenantId));
  const view = await load(here, () => api.launch.getProject(tenantId, brandId));

  if (view === null) {
    return (
      <div className="space-y-6">
        <EmptyState>
          ยังไม่มีโปรเจกต์เปิดตัวเว็บ บันทึกโจทย์ด้านล่าง หรือให้ Claude ร่างด้วยพรอมต์ launch_intake
        </EmptyState>
        {access.manage ? (
          <Card title="โจทย์การเปิดตัวเว็บ">
            <IntakeForm
              action={saveLaunchIntakeAction.bind(null, tenantId, brandId)}
              brief={null}
            />
          </Card>
        ) : null}
      </div>
    );
  }

  const [dossier, keywords, competitors, opportunities, geo, performance] = await Promise.all([
    load(here, () => api.launch.dossier(tenantId, brandId)),
    load(here, () => api.launch.listKeywords(tenantId, brandId)),
    load(here, () => api.launch.listCompetitors(tenantId, brandId)),
    load(here, () => api.launch.listOpportunities(tenantId, brandId)),
    load(here, () => api.launch.geo(tenantId, brandId)),
    load(here, () => api.launch.performance(tenantId, brandId)),
  ]);
  const { project } = view;
  const researching = project.openGate === null && ['intake', 'research'].includes(project.stage);

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-slate-600">
        งานวิจัยทุกชิ้นมีแหล่งที่มา อ่านหน้าสาธารณะทีละหน้า ไม่เก็บข้อมูลส่วนบุคคล และไม่แบ่งกลุ่มตามภาวะสุขภาพ
        ด่านอนุมัติงานวิจัยเปิดได้เมื่อ Research Dossier ผ่านด่านคุณภาพทุกข้อ และลูกค้ายืนยันกลุ่มลูกค้าเป็นขั้นสุดท้ายของการวิจัย
      </p>

      <Card title="ขั้นและด่านอนุมัติ">
        <StageTimeline
          view={view}
          decide={(gate) =>
            canDecide(access, gate) ? (
              <GateDecisionForm
                action={decideLaunchGateAction.bind(null, tenantId, brandId, gate)}
                gate={gate}
              />
            ) : null
          }
        />
        {access.manage ? (
          <div className="mt-4 flex flex-wrap gap-4">
            {project.stage === 'intake' && project.openGate === null ? (
              <ActionButton
                action={approveLaunchIntakeAction.bind(null, tenantId, brandId)}
                label="อนุมัติโจทย์ เริ่มวิจัย"
                pendingLabel="กำลังบันทึก…"
              />
            ) : null}
            {project.stage === 'research' && project.openGate === null ? (
              <ActionButton
                action={submitLaunchGateAction.bind(null, tenantId, brandId, 'research_approved')}
                label="ส่ง Research Dossier ขออนุมัติ"
                pendingLabel="กำลังส่ง…"
              />
            ) : null}
            {project.stage === 'research_approved' && project.openGate === null ? (
              <ActionButton
                action={submitLaunchGateAction.bind(null, tenantId, brandId, 'personas_confirmed')}
                label="ส่งให้ลูกค้ายืนยันกลุ่มลูกค้า"
                pendingLabel="กำลังส่ง…"
              />
            ) : null}
            {project.stage === 'personas_confirmed' && project.openGate === null ? (
              <ActionButton
                action={startLaunchStrategyAction.bind(null, tenantId, brandId)}
                label="เริ่มขั้นวางกลยุทธ์"
                pendingLabel="กำลังบันทึก…"
              />
            ) : null}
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

      <Card title="โจทย์ (Launch Brief)">
        <BriefSummary brief={view.brief} />
        {access.manage && project.stage === 'intake' && project.openGate === null ? (
          <div className="mt-4">
            <IntakeForm
              action={saveLaunchIntakeAction.bind(null, tenantId, brandId)}
              brief={view.brief}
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
            access.manage ? (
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
            access.manage && researching ? (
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
        {access.manage && researching ? (
          <div className="mt-4 space-y-4">
            <PerformanceRunForm
              action={requestPerformanceRunAction.bind(null, tenantId, brandId)}
            />
            {performance.waiver === null ? (
              <WaiverForm action={setLaunchWaiverAction.bind(null, tenantId, brandId)} />
            ) : (
              <ActionButton
                action={clearLaunchWaiverAction.bind(null, tenantId, brandId)}
                label="ยกเลิกการยกเว้น"
                pendingLabel="กำลังบันทึก…"
              />
            )}
          </div>
        ) : null}
      </Card>

      {access.manage && !['intake'].includes(project.stage) && project.openGate === null ? (
        <Card title="ย้อนขั้น">
          <ReopenForm action={reopenLaunchAction.bind(null, tenantId, brandId)} />
        </Card>
      ) : null}
    </div>
  );
}
