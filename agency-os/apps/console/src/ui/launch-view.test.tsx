// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  competitors,
  dossier,
  geo,
  opportunity,
  performance,
  plannerMark,
  programView,
  projectView,
  PROGRAM_ID,
  universe,
} from '../../test/launch-fixtures';
import {
  assistantLabel,
  checkLabel,
  collectorLabel,
  collectorStateLabel,
  conversionLabel,
  coverageLabel,
  exclusionLabel,
  formatLabel,
  gateLabel,
  intentLabel,
  keywordSourceLabel,
  plannerExportNote,
  programStageLabel,
  rateVital,
  REOPEN_REASONS,
  reopenReasonLabel,
  runStatusLabel,
  stageActionLabel,
  stageLabel,
  strategyLabel,
} from './launch-labels';
import {
  BriefSummary,
  CollectorList,
  CompetitorBoardView,
  DossierChecks,
  DossierDocument,
  GeoBoardView,
  KeywordTable,
  OpportunityTable,
  PerformanceView,
  ProgressList,
  StageTimeline,
  Vital,
  waitingText,
} from './launch-view';

afterEach(cleanup);

describe('launch labels', () => {
  it('names every enum in Thai and shows unknown values as they are', () => {
    expect(stageLabel('research')).toBe('รองานวิจัยแบรนด์');
    expect(stageLabel('personas_confirmed')).toContain('ขั้นเดิม');
    expect(gateLabel('personas_confirmed')).toBe('ลูกค้ายืนยันกลุ่มลูกค้า');
    expect(programStageLabel('submitted')).toContain('รอตัดสิน');
    expect(checkLabel('scope_complete')).toBe('มีขอบเขตงานวิจัยครบ');
    expect(stageActionLabel('reopened')).toBe('ย้อนขั้น');
    expect(checkLabel('geo_baseline')).toContain('GEO');
    expect(intentLabel('transactional')).toBe('ซื้อ/จอง');
    expect(keywordSourceLabel('chat_recorded')).toContain('Claude');
    expect(coverageLabel('page_two')).toBe('หน้า 2');
    expect(assistantLabel('google_ai_overviews')).toBe('Google AI Overviews');
    expect(exclusionLabel('forbidden_claim')).toContain('ต้องห้าม');
    expect(reopenReasonLabel('client_request')).toBe('ลูกค้าขอ');
    expect(collectorLabel('youtube')).toContain('YouTube');
    expect(collectorStateLabel('not_configured')).toContain('ยังไม่ได้ตั้งค่า');
    expect(formatLabel('faq')).toBe('FAQ');
    expect(runStatusLabel('failed')).toBe('วัดไม่สำเร็จ');
    expect(strategyLabel('desktop')).toBe('เดสก์ท็อป');
    expect(conversionLabel('b2b_quote')).toBe('ขอใบเสนอราคา (องค์กร)');
    expect(conversionLabel('phone_call')).toBe('โทรติดต่อ');
    expect(stageLabel('mystery')).toBe('mystery');
    expect(REOPEN_REASONS).toHaveLength(5);
  });

  it('rates Core Web Vitals against the web.dev thresholds', () => {
    expect(rateVital('lcpMs', 2500)).toBe('good');
    expect(rateVital('lcpMs', 4000)).toBe('needs_improvement');
    expect(rateVital('inpMs', 501)).toBe('poor');
    expect(rateVital('cls', 0.1)).toBe('good');
  });
});

describe('StageTimeline', () => {
  const RESEARCH = '/t/x/brands/y/research';

  it('shows the stages, the brand research it waits on and the history', () => {
    render(<StageTimeline view={projectView()} researchHref={RESEARCH} />);
    const stages = screen.getByRole('list', { name: 'ขั้นของการเปิดตัวเว็บ' });
    expect(within(stages).getByText(/รองานวิจัยแบรนด์ · ขั้นปัจจุบัน/)).toBeTruthy();
    expect(within(stages).getByText(/ออกแบบ \(ล็อกไว้ถึง Web 1\)/)).toBeTruthy();
    expect(within(stages).queryByText(/ขั้นเดิม/)).toBeNull();
    const research = screen.getByLabelText('งานวิจัยแบรนด์');
    expect(within(research).getByText('กำลังเก็บข้อมูลวิจัย')).toBeTruthy();
    expect(within(research).getByRole('link', { name: 'เปิดแท็บวิจัยแบรนด์' })).toHaveProperty(
      'href',
      expect.stringContaining(RESEARCH) as string,
    );
    expect(
      screen.getByText('งานต่อไปทำใน Claude ด้วยพรอมต์ research_market_and_audience'),
    ).toBeTruthy();
    const history = screen.getByRole('list', { name: 'ประวัติ' });
    expect(within(history).getByText(/เหตุผล: โจทย์เปลี่ยน · ลูกค้าเปลี่ยนเป้า/)).toBeTruthy();
    expect(within(history).getByText(/ไม่อนุมัติ \(อนุมัติงานวิจัย\)/)).toBeTruthy();
  });

  it('shows who submitted research waits on, and research not started yet', () => {
    render(
      <StageTimeline
        view={projectView(
          {},
          { waitingOn: 'research_approval', prompt: null },
          { stage: 'submitted' },
        )}
        researchHref={RESEARCH}
      />,
    );
    expect(screen.getByText(/รอ agency_owner หรือ strategist อนุมัติงานวิจัยแบรนด์/)).toBeTruthy();
    cleanup();
    render(
      <StageTimeline
        view={projectView({}, {}, { programId: null, stage: null })}
        researchHref={RESEARCH}
      />,
    );
    expect(screen.getByText('ยังไม่เริ่ม')).toBeTruthy();
  });

  it('shows the dossier a launch consumed and a launch left at a legacy stage', () => {
    render(
      <StageTimeline
        view={projectView(
          { stage: 'personas_confirmed', researchProgramId: PROGRAM_ID, researchDossierVersion: 2 },
          { prompt: null },
          { stage: 'approved', approved: true, approvedDossierVersion: 3 },
        )}
        researchHref={RESEARCH}
      />,
    );
    expect(screen.getByText(/ค้างอยู่ที่ขั้นเดิม/)).toBeTruthy();
    expect(screen.getByText(/Dossier ฉบับที่อนุมัติ 3/)).toBeTruthy();
    expect(screen.getByText('โปรเจกต์นี้ใช้ Dossier ฉบับที่ 2')).toBeTruthy();
    expect(screen.getByText('ขั้นนี้ไม่มีงานให้ Claude ทำต่อ')).toBeTruthy();
  });

  it('names who research waits on', () => {
    expect(waitingText('research_approval')).toContain('strategist');
    expect(waitingText(null)).toBeNull();
  });
});

describe('progress, collectors and the brief', () => {
  it('lists progress and collectors', () => {
    const view = programView();
    render(
      <>
        <ProgressList progress={view.progress} />
        <CollectorList collectors={view.collectors} />
      </>,
    );
    expect(screen.getByText(/คีย์เวิร์ด ≥ 150 คำ พร้อม intent · 12\/150/)).toBeTruthy();
    expect(screen.getAllByText('ครบ')).toHaveLength(1);
    expect(screen.getByText('keyword_planner_not_configured')).toBeTruthy();
    expect(screen.getByText('พร้อมใช้')).toBeTruthy();
  });

  it('shows the brief with its baseline, or how to start without one', () => {
    render(<BriefSummary brief={projectView().brief} />);
    expect(screen.getByText('เพิ่มการจอง session ที่บ้าน')).toBeTruthy();
    expect(screen.getByText(/ฝ่าย HR · conversion ขอใบเสนอราคา/)).toBeTruthy();
    expect(screen.getByText('ข้อจำกัด: ห้ามอ้างผลทางการแพทย์')).toBeTruthy();
    expect(screen.getByText('5.0%')).toBeTruthy();
    expect(screen.getAllByText('-').length).toBeGreaterThan(0);
    cleanup();
    const brief = projectView().brief;
    if (brief === null) throw new Error('fixture');
    render(
      <BriefSummary
        brief={{
          ...brief,
          currentSiteUrl: null,
          constraints: [],
          baseline: { ...brief.baseline, searchConsoleSyncedThrough: null },
        }}
      />,
    );
    expect(screen.getByText(/เว็บเดิม ยังไม่มี/)).toBeTruthy();
    cleanup();
    render(<BriefSummary brief={null} />);
    expect(screen.getByText(/ยังไม่มีโจทย์/)).toBeTruthy();
    cleanup();
    render(<BriefSummary brief={programView().scope} noun="ขอบเขตงานวิจัย" empty="ว่าง" />);
    expect(screen.getByText(/ขอบเขตงานวิจัยฉบับที่ 1/)).toBeTruthy();
    cleanup();
    render(<BriefSummary brief={null} empty="ว่าง" />);
    expect(screen.getByText('ว่าง')).toBeTruthy();
  });
});

describe('research tables', () => {
  it('shows the keyword universe with volumes, rankings and health flags', () => {
    render(<KeywordTable universe={universe()} />);
    expect(screen.getByText(/2 คำ · 1 กลุ่ม/)).toBeTruthy();
    expect(screen.getByText('12.3 · 300 impressions')).toBeTruthy();
    expect(screen.getByText(/100–1,000/)).toBeTruthy();
    expect(screen.getByText('อ้างภาวะสุขภาพ (ใช้เป็นข้อมูลเท่านั้น)')).toBeTruthy();
    expect(screen.getByText('ยังไม่ติด')).toBeTruthy();
    cleanup();
    render(<KeywordTable universe={{ ...universe(), keywords: [] }} />);
    expect(screen.getByText(/ยังไม่มีคีย์เวิร์ด/)).toBeTruthy();
  });

  it('marks a volume from an approved Planner export with the shown text, label and day', () => {
    const base = universe();
    const [first, second] = base.keywords;
    if (first === undefined || second === undefined) throw new Error('fixture');
    render(
      <KeywordTable
        universe={{
          ...base,
          stats: { ...base.stats, withVolume: 2, withPlannerVolume: 1 },
          keywords: [
            {
              ...first,
              source: 'keyword_planner',
              volume: { min: 1000, max: 10000, source: 'keyword_planner' },
              plannerExport: plannerMark(),
            },
            second,
          ],
        }}
      />,
    );
    expect(screen.getByText(/มีปริมาณค้นหา 2 คำ \(จาก Planner \(export\) 1 คำ\)/)).toBeTruthy();
    const row = screen.getByRole('row', { name: /ซาวด์บาธ ราคา/ });
    expect(within(row).getByText('Planner (export)')).toBeTruthy();
    expect(within(row).getByText(/1,000–10,000/)).toBeTruthy();
    expect(
      within(row).getByText('แสดงใน Planner: 1K – 10K · Planner TH ธ.ค. · ส่งออกเมื่อ 1 ธ.ค. 2569'),
    ).toBeTruthy();
    // A volume without an export keeps its own source and no marking.
    const other = screen.getByRole('row', { name: /ซาวด์บาธ นอนไม่หลับ/ });
    expect(within(other).queryByText('Planner (export)')).toBeNull();
    expect(within(other).getByText(/100–1,000 \(Claude บันทึก/)).toBeTruthy();
  });

  it('writes the Planner (export) note with ISO or formatted days', () => {
    expect(plannerExportNote(plannerMark())).toBe(
      'Planner (export): 1K – 10K · Planner TH ธ.ค. · ส่งออกเมื่อ 2026-12-01',
    );
    expect(plannerExportNote(plannerMark(), () => 'วันนี้')).toBe(
      'Planner (export): 1K – 10K · Planner TH ธ.ค. · ส่งออกเมื่อ วันนี้',
    );
  });

  it('shows competitors and the gap table', () => {
    render(<CompetitorBoardView board={competitors()} />);
    expect(screen.getByRole('link', { name: 'Rival Studio' })).toHaveProperty(
      'href',
      'https://rival.example/',
    );
    expect(screen.getByText('หน้า 2 (อันดับ 14)')).toBeTruthy();
    expect(screen.getByText('มีช่องว่าง')).toBeTruthy();
    expect(screen.getByText('ครอบคลุมแล้ว')).toBeTruthy();
    cleanup();
    render(<CompetitorBoardView board={{ competitors: [], gaps: [], rows: [] }} />);
    expect(screen.getByText(/ยังไม่มีคู่แข่ง/)).toBeTruthy();
  });

  it('shows opportunities with their score, the send button only for unsent active ones', () => {
    render(
      <OpportunityTable
        opportunities={[
          opportunity(),
          opportunity({
            id: 'sent',
            title: 'ส่งแล้ว',
            contentItemId: 'item',
            format: null,
            angle: null,
          }),
          opportunity({
            id: 'out',
            title: 'ตัดออก',
            status: 'excluded',
            exclusionReason: 'health_condition',
            alternativeAngle: 'พักผ่อนอย่างลึก',
          }),
          opportunity({ id: 'out2', title: 'ตัดออก 2', status: 'excluded', exclusionReason: null }),
        ]}
        send={(row) => <button type="button">ส่ง {row.id}</button>}
      />,
    );
    expect(screen.getByRole('button', { name: /ส่ง 01938f3e/ })).toBeTruthy();
    expect(screen.getByText('ส่งไปคอนเทนต์แล้ว')).toBeTruthy();
    expect(screen.getByText('ตัดออก: อ้างภาวะสุขภาพ')).toBeTruthy();
    expect(screen.getByText('มุมทดแทน: พักผ่อนอย่างลึก')).toBeTruthy();
    expect(screen.getAllByText('มุม: ราคาแบบแพ็กเกจ')).toHaveLength(3);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getAllByText('36')).toHaveLength(4);
    cleanup();
    render(<OpportunityTable opportunities={[]} send={() => null} />);
    expect(screen.getByText(/ยังไม่มีหัวข้อคอนเทนต์/)).toBeTruthy();
  });
});

describe('GEO and performance', () => {
  it('shows share of voice per assistant, the baseline and the comparison', () => {
    render(<GeoBoardView geo={geo()} capture={<button type="button">capture</button>} />);
    expect(screen.getByText(/ตอบแล้ว 1\/2 คำถาม/)).toBeTruthy();
    expect(screen.getByText('ChatGPT')).toBeTruthy();
    expect(screen.getByText(/Baseline วันที่/)).toBeTruthy();
    expect(screen.getByText(/\+50.0 จุด .* -10.0 จุด · ถึงรอบเทียบ 30 วัน/)).toBeTruthy();
    expect(screen.getByText(/Rival Studio \(1\)/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'capture' })).toBeTruthy();
    cleanup();
    const board = geo();
    render(
      <GeoBoardView
        geo={{
          summary: {
            ...board.summary,
            answers: 0,
            byAssistant: [],
            competitorMentions: [],
            mentionRate: null,
          },
          baseline: null,
          comparison: {
            ...board.comparison,
            due: [],
            mentionRateDelta: null,
          } as typeof board.comparison,
        }}
      />,
    );
    expect(screen.getByText(/ยังไม่มีคำตอบ/)).toBeTruthy();
    expect(screen.getByText('ยังไม่ได้บันทึก baseline')).toBeTruthy();
  });

  it('shows summaries without assistants or competitors', () => {
    const board = geo();
    render(
      <GeoBoardView
        geo={{
          summary: { ...board.summary, byAssistant: [], competitorMentions: [] },
          baseline: null,
          comparison: null,
        }}
      />,
    );
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows measurements with their ratings, failures and the waiver', () => {
    render(<PerformanceView board={performance()} />);
    expect(screen.getByText(/คะแนน Performance 71/)).toBeTruthy();
    expect(screen.getAllByText('ควรปรับ').length).toBeGreaterThan(0);
    expect(screen.getByText('แย่')).toBeTruthy();
    expect(screen.getByText(/วัดไม่สำเร็จ \(page_not_measurable\)/)).toBeTruthy();
    cleanup();
    const board = performance();
    const [first] = board.runs;
    if (first?.measurement === null || first === undefined) throw new Error('fixture');
    render(
      <PerformanceView
        board={{
          currentSiteUrl: null,
          waiver: 'ยังไม่มีเว็บเดิม',
          runs: [{ ...first, measurement: { ...first.measurement, field: null } }],
        }}
      />,
    );
    expect(screen.getByText(/โจทย์ยังไม่ระบุ · ยกเว้นการวัด: ยังไม่มีเว็บเดิม/)).toBeTruthy();
    expect(screen.getByText(/ยังไม่มีข้อมูลผู้ใช้จริง/)).toBeTruthy();
    cleanup();
    render(<PerformanceView board={{ currentSiteUrl: null, waiver: null, runs: [] }} />);
    expect(screen.getByText('ยังไม่ได้วัดความเร็ว')).toBeTruthy();
  });

  it('formats a vital or a dash', () => {
    render(
      <>
        <Vital label="CLS" vital="cls" value={0.3} />
        <Vital label="INP" vital="inpMs" value={null} />
      </>,
    );
    expect(screen.getByText(/CLS 0.300/)).toBeTruthy();
    expect(screen.getByText('INP -')).toBeTruthy();
  });
});

describe('the dossier', () => {
  it('lists the checks with pass or fail and the reason', () => {
    render(<DossierChecks checks={dossier().checks} />);
    expect(screen.getByText('ผ่าน')).toBeTruthy();
    expect(screen.getByText('ไม่ผ่าน')).toBeTruthy();
    expect(screen.getByText('Needs at least 150 keywords with intent')).toBeTruthy();
  });

  it('renders every section as one document, excluded topics separately', () => {
    render(<DossierDocument dossier={dossier()} />);
    for (const heading of [
      'ด่านคุณภาพ',
      'ขอบเขตงานวิจัยและ baseline',
      'กลุ่มลูกค้า',
      'ข้อค้นพบ',
      'ช่องว่างจากคู่แข่ง',
      'หัวข้อคอนเทนต์ที่แนะนำ',
      'หัวข้อที่ห้ามใช้',
      'GEO baseline',
      'ความเร็วเว็บเดิม',
    ]) {
      expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
    }
    expect(screen.getByText(/ยังไม่ผ่านด่านคุณภาพ/)).toBeTruthy();
    expect(screen.getByText(/=ซาวด์บาธรักษาโรคนอนไม่หลับ · อ้างภาวะสุขภาพ · มุมทดแทน/)).toBeTruthy();
    expect(screen.getByText(/อยากรู้ราคา \(อ่อน\)/)).toBeTruthy();
    expect(screen.getByText(/คีย์เวิร์ด \(2 คำ\)/)).toBeTruthy();
    expect(screen.queryByText(/Planner \(export\)/)).toBeNull();
  });

  it('marks a dossier keyword whose volume comes from a Planner export', () => {
    const base = dossier();
    render(
      <DossierDocument
        dossier={{
          ...base,
          keywords: base.keywords.map((row, index) =>
            index === 0 ? { ...row, plannerExport: plannerMark() } : row,
          ),
        }}
      />,
    );
    expect(
      screen.getByText(
        /ซาวด์บาธ ราคา · .* · Planner \(export\): 1K – 10K · Planner TH ธ.ค. · ส่งออกเมื่อ 1 ธ.ค. 2569/,
      ),
    ).toBeTruthy();
  });

  it('renders a dossier without a scope, run or excluded topics', () => {
    const base = dossier();
    render(
      <DossierDocument
        dossier={{
          ...base,
          passed: true,
          scope: null,
          opportunities: base.opportunities.filter((row) => row.status === 'active'),
          performance: { run: null, waiver: 'ไม่มีเว็บเดิม' },
        }}
      />,
    );
    expect(screen.getByText('ยังไม่มีขอบเขตงานวิจัย')).toBeTruthy();
    expect(screen.getByText('ไม่มี')).toBeTruthy();
    expect(screen.getByText('ยกเว้น: ไม่มีเว็บเดิม')).toBeTruthy();
    expect(screen.getByText(/ผ่านด่านคุณภาพทุกข้อ/)).toBeTruthy();
    cleanup();
    render(<DossierDocument dossier={{ ...base, performance: { run: null, waiver: null } }} />);
    expect(screen.getByText('ยังไม่ได้วัด')).toBeTruthy();
  });
});
