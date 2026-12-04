import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  approveLaunchIntakeAction,
  reopenLaunchAction,
  saveLaunchIntakeAction,
  startLaunchStrategyAction,
} from '../../../../../actions';
import { launchAccess } from '../../../../../../server/launch/access';
import { load, membershipOf, requireApi } from '../../../../../../server/request';
import { Card, EmptyState } from '../../../../../../ui/components';
import { ActionButton } from '../../../../../../ui/forms/action-button';
import { IntakeForm, ReopenForm } from '../../../../../../ui/forms/launch-forms';
import { BriefSummary, StageTimeline } from '../../../../../../ui/launch-view';

export const metadata: Metadata = { title: 'เปิดตัวเว็บ' };

/**
 * Website launch (ADR 0044 as amended by ADR 0047): the launch project's stage, its brief and
 * baseline, and the brand research it waits on. Research lives in the research tab; the launch
 * starts its strategy once that research is approved.
 */
export default async function LaunchPage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const brand = `/t/${tenantId}/brands/${brandId}`;
  const here = `${brand}/launch`;
  const api = await requireApi(here);
  const access = launchAccess(await membershipOf(tenantId));
  const view = await load(here, () => api.launch.getProject(tenantId, brandId));

  if (view === null) {
    return (
      <div className="space-y-6">
        <EmptyState>
          ยังไม่มีโปรเจกต์เปิดตัวเว็บ บันทึกโจทย์ด้านล่าง หรือให้ Claude ร่างด้วยพรอมต์ launch_intake
          งานวิจัยแบรนด์ทำในแท็บวิจัยแบรนด์ได้เลยโดยไม่ต้องรอโจทย์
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

  const { project } = view;
  const canStart = view.next.stage === 'strategy' && view.research.approved;

  return (
    <div className="space-y-6">
      <Card title="ขั้นของการเปิดตัวเว็บ">
        <StageTimeline view={view} researchHref={`${brand}/research`} />
        {access.manage ? (
          <div className="mt-4 flex flex-wrap gap-4">
            {project.stage === 'intake' ? (
              <ActionButton
                action={approveLaunchIntakeAction.bind(null, tenantId, brandId)}
                label="อนุมัติโจทย์"
                pendingLabel="กำลังบันทึก…"
              />
            ) : null}
            {canStart ? (
              <ActionButton
                action={startLaunchStrategyAction.bind(null, tenantId, brandId)}
                label="เริ่มขั้นวางกลยุทธ์ด้วยงานวิจัยที่อนุมัติแล้ว"
                pendingLabel="กำลังบันทึก…"
              />
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card title="โจทย์ (Launch Brief)">
        <BriefSummary brief={view.brief} />
        {access.manage && project.stage === 'intake' ? (
          <div className="mt-4">
            <IntakeForm
              action={saveLaunchIntakeAction.bind(null, tenantId, brandId)}
              brief={view.brief}
            />
          </div>
        ) : null}
      </Card>

      {access.manage && project.stage !== 'intake' ? (
        <Card title="ย้อนขั้น">
          <ReopenForm action={reopenLaunchAction.bind(null, tenantId, brandId)} />
        </Card>
      ) : null}
    </div>
  );
}
