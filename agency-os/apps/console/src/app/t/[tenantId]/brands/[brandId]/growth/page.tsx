import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  decideLessonAction,
  proposeLessonRetirementAction,
  saveGrowthSettingsAction,
  setTrendStatusAction,
} from '../../../../../actions';
import { CONTENT_FORMATS, CONTENT_GOALS } from '../../../../../../server/actions/content-inputs';
import { exampleBriefFrom } from '../../../../../../server/growth/example-query';
import { load, requireApi } from '../../../../../../server/request';
import { Card } from '../../../../../../ui/components';
import { ActionButton } from '../../../../../../ui/forms/action-button';
import { GrowthSettingsForm, LessonDecisionForm } from '../../../../../../ui/forms/growth-forms';
import {
  ExampleLookupForm,
  NextTestsView,
  WinningExamplesView,
} from '../../../../../../ui/growth-learning';
import {
  AbTests,
  FadingTrendItems,
  Playbook,
  QualitySummary,
  ScorecardNote,
  ScorecardWeeks,
  StoppedWorking,
  TopItems,
  TrendBoard,
  WorkingNowList,
} from '../../../../../../ui/growth-view';

export const metadata: Metadata = { title: 'เติบโต' };

/**
 * The Growth Content Loop (ADR 0040): what is trending for the brand, what brings leads now and
 * what stopped working, and the playbook of lessons a person approves. Claude researches trends,
 * writes from them and proposes lessons over MCP; the server checks the evidence. Level 1 of the
 * learning creator (ADR 0043) adds this week's suggestion of what to test and a lookup of the
 * brand's winning examples (a plain GET form).
 */
export default async function GrowthPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly tenantId: string; readonly brandId: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}): Promise<ReactNode> {
  const { tenantId, brandId } = await params;
  const brief = exampleBriefFrom(await searchParams);
  const base = `/t/${tenantId}/brands/${brandId}`;
  const here = `${base}/growth`;
  const api = await requireApi(here);
  const [trends, card, next, examples, lessons, settings] = await Promise.all([
    load(here, () => api.growth.listTrends(tenantId, brandId)),
    load(here, () => api.growth.scorecard(tenantId, brandId)),
    load(here, () => api.growth.recommendations(tenantId, brandId)),
    brief === undefined
      ? undefined
      : load(here, () => api.growth.findExamples(tenantId, brandId, brief)),
    load(here, () => api.growth.listLessons(tenantId, brandId)),
    load(here, () => api.growth.getSettings(tenantId, brandId)),
  ]);
  const itemHref = (id: string) => `${base}/content/${id}`;

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-slate-600">
        เทรนด์มาจากคำค้นของแบรนด์เอง (ระบบเก็บทุกวัน) และหน้าสาธารณะที่ทีมอ่านทีละหน้าพร้อมอ้างอิงที่มา
        ไม่มีการเก็บข้อมูลส่วนบุคคล บทเรียนทุกข้อต้องมีข้อมูลรองรับและผ่านการอนุมัติโดยคน และไม่เปลี่ยนตัวตนของแบรนด์
        (น้ำเสียง ตำแหน่ง คำต้องห้าม) ซึ่งต้องแก้ผ่านโปรไฟล์แบรนด์เท่านั้น
      </p>

      <Card title="เทรนด์">
        <TrendBoard
          signals={trends}
          actions={(signal) => (
            <div className="flex flex-col gap-2">
              {signal.status === 'used' ? null : (
                <ActionButton
                  action={setTrendStatusAction.bind(null, tenantId, brandId, signal.id, 'used')}
                  label="ใช้แล้ว"
                  pendingLabel="กำลังบันทึก…"
                />
              )}
              <ActionButton
                action={setTrendStatusAction.bind(null, tenantId, brandId, signal.id, 'dismissed')}
                label="ไม่ใช้"
                pendingLabel="กำลังบันทึก…"
              />
            </div>
          )}
        />
      </Card>

      <Card title="แนวทางสัปดาห์นี้">
        <NextTestsView next={next} />
      </Card>

      <Card title="ตัวอย่างที่ได้ผล">
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            ค้นชิ้นที่แบรนด์เคยเผยแพร่และหัวข้อใกล้กับสิ่งที่จะเขียน เรียงตามลีดที่ได้จริง (ผลใหม่มีน้ำหนักมากกว่า) Claude
            ใช้เครื่องมือเดียวกันก่อนเขียนทุกครั้ง เพื่อเรียนรู้จากสิ่งที่ได้ผล ไม่ใช่ลอก
          </p>
          <ExampleLookupForm brief={brief} formats={CONTENT_FORMATS} goals={CONTENT_GOALS} />
          {examples === undefined ? null : (
            <WinningExamplesView found={examples} itemHref={itemHref} />
          )}
        </div>
      </Card>

      <Card title="ลีดจากคอนเทนต์">
        <div className="space-y-6">
          <ScorecardNote card={card} />
          <ScorecardWeeks weeks={card.weeks} />
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">ชิ้นที่นำลีดมากที่สุด</h3>
            <TopItems items={card.topItems} itemHref={itemHref} />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-700">ได้ผลตอนนี้</h3>
              <WorkingNowList ranked={card.workingNow} />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-700">หยุดได้ผล</h3>
              <StoppedWorking
                fatigued={card.stoppedWorking.fatigued}
                fadingTrends={card.stoppedWorking.fadingTrends}
              />
            </div>
          </div>
          {card.itemsOnFadingTrends.length === 0 ? null : (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-700">
                คอนเทนต์ที่ใช้เทรนด์ที่กำลังลงหรือหมดกระแส
              </h3>
              <FadingTrendItems items={card.itemsOnFadingTrends} itemHref={itemHref} />
            </div>
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-700">การทดสอบ A/B</h3>
              <AbTests tests={card.abTests} />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-700">คุณภาพงาน</h3>
              <QualitySummary quality={card.quality} halfLifeWeeks={card.halfLifeWeeks} />
            </div>
          </div>
        </div>
      </Card>

      <Card title="Playbook ของแบรนด์">
        <Playbook
          lessons={lessons}
          decide={(lesson) => (
            <LessonDecisionForm
              action={decideLessonAction.bind(null, tenantId, brandId, lesson.id)}
              lessonId={lesson.id}
              retiring={lesson.pendingAction === 'retire'}
            />
          )}
          retire={(lesson) => (
            <ActionButton
              action={proposeLessonRetirementAction.bind(null, tenantId, brandId, lesson.id)}
              label="เสนอเลิกใช้"
              pendingLabel="กำลังส่ง…"
            />
          )}
        />
      </Card>

      <Card title="ตั้งค่า">
        <GrowthSettingsForm
          action={saveGrowthSettingsAction.bind(null, tenantId, brandId)}
          settings={settings}
        />
      </Card>
    </div>
  );
}
