import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  decidePersonaAction,
  decidePlannerExportAction,
  retirePersonaAction,
} from '../../../../../actions';
import { load, requireApi } from '../../../../../../server/request';
import { Card } from '../../../../../../ui/components';
import { ActionButton } from '../../../../../../ui/forms/action-button';
import {
  PersonaDecisionForm,
  PlannerExportDecisionForm,
} from '../../../../../../ui/forms/insight-forms';
import {
  EvidenceList,
  FindingList,
  PersonaCards,
  PersonaLeadsTable,
} from '../../../../../../ui/insight-view';
import { PlannerExportList } from '../../../../../../ui/planner-export-view';

export const metadata: Metadata = { title: 'กลุ่มลูกค้า' };

/**
 * Audiences (ADR 0035): the evidence Claude recorded from the brand's own data and public pages
 * read one at a time, the findings it supports, the personas a person confirms here, the leads
 * each persona's content brought, and the Keyword Planner exports a person approves here
 * (ADR 0045). Only pending exports have their rows read: at most 5 can wait per brand.
 */
export default async function AudiencePage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/audience`;
  const api = await requireApi(here);
  const [personas, findings, evidence, leads, plannerExports] = await Promise.all([
    load(here, () => api.insight.listPersonas(tenantId, brandId)),
    load(here, () => api.insight.listFindings(tenantId, brandId)),
    load(here, () => api.insight.listEvidence(tenantId, brandId)),
    load(here, () => api.insight.personaLeads(tenantId, brandId)),
    load(here, () => api.insight.listPlannerExports(tenantId, brandId)),
  ]);
  const pendingExports = await Promise.all(
    plannerExports
      .filter((item) => item.status === 'pending_approval')
      .map((item) => load(here, () => api.insight.getPlannerExport(tenantId, brandId, item.id))),
  );
  const exportDetails = new Map(pendingExports.map((detail) => [detail.id, detail]));

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-slate-600">
        กลุ่มลูกค้าสร้างจากข้อมูลรวมยอดหรือข้อความที่ไม่ระบุตัวตนเท่านั้น ทุกข้อค้นพบมีหลักฐานและแหล่งที่มา
        ไม่แบ่งกลุ่มตามภาวะสุขภาพ (ใช้มุมความเครียดหรือการพักผ่อนแทน) และทุกกลุ่มต้องมีคนยืนยันก่อนใช้กับคอนเทนต์
        กลุ่มที่หลักฐานเก่ากว่า 8 สัปดาห์จะถูกติดป้ายให้ยืนยันใหม่
      </p>

      <Card title="กลุ่มลูกค้า">
        <PersonaCards
          personas={personas}
          decide={(persona) => (
            <PersonaDecisionForm
              action={decidePersonaAction.bind(null, tenantId, brandId, persona.id)}
              personaId={persona.id}
              reconfirming={persona.lastConfirmedAt !== undefined}
            />
          )}
          retire={(persona) => (
            <ActionButton
              action={retirePersonaAction.bind(null, tenantId, brandId, persona.id)}
              label="เลิกใช้"
              pendingLabel="กำลังบันทึก…"
            />
          )}
        />
      </Card>

      <Card title="ลีดแยกตามกลุ่มลูกค้า">
        <PersonaLeadsTable leads={leads} />
      </Card>

      <Card title="ปริมาณการค้นหาจาก Keyword Planner">
        <PlannerExportList
          exports={plannerExports}
          details={exportDetails}
          decide={(item) => (
            <PlannerExportDecisionForm
              action={decidePlannerExportAction.bind(null, tenantId, brandId, item.id)}
              exportId={item.id}
            />
          )}
        />
      </Card>

      <Card title="ข้อค้นพบ">
        <FindingList findings={findings} />
      </Card>

      <Card title="หลักฐาน">
        <EvidenceList evidence={evidence} />
      </Card>
    </div>
  );
}
