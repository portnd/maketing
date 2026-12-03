import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { decidePersonaAction, retirePersonaAction } from '../../../../../actions';
import { load, requireApi } from '../../../../../../server/request';
import { Card } from '../../../../../../ui/components';
import { ActionButton } from '../../../../../../ui/forms/action-button';
import { PersonaDecisionForm } from '../../../../../../ui/forms/insight-forms';
import {
  EvidenceList,
  FindingList,
  PersonaCards,
  PersonaLeadsTable,
} from '../../../../../../ui/insight-view';

export const metadata: Metadata = { title: 'กลุ่มลูกค้า' };

/**
 * Audiences (ADR 0035): the evidence Claude recorded from the brand's own data and public pages
 * read one at a time, the findings it supports, the personas a person confirms here, and the
 * leads each persona's content brought.
 */
export default async function AudiencePage({
  params,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const here = `/t/${tenantId}/brands/${brandId}/audience`;
  const api = await requireApi(here);
  const [personas, findings, evidence, leads] = await Promise.all([
    load(here, () => api.insight.listPersonas(tenantId, brandId)),
    load(here, () => api.insight.listFindings(tenantId, brandId)),
    load(here, () => api.insight.listEvidence(tenantId, brandId)),
    load(here, () => api.insight.personaLeads(tenantId, brandId)),
  ]);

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

      <Card title="ข้อค้นพบ">
        <FindingList findings={findings} />
      </Card>

      <Card title="หลักฐาน">
        <EvidenceList evidence={evidence} />
      </Card>
    </div>
  );
}
