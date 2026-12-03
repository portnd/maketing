// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { NextTests, WinningExamples } from '../server/api/growth-client';
import {
  ExampleLookupForm,
  examplesNote,
  NextTestsView,
  WinningExamplesView,
} from './growth-learning';

afterEach(cleanup);

const arm = (
  value: string,
  overrides: Partial<NextTests['families']['format']['arms'][number]> = {},
) => ({
  value,
  items: 8,
  leadItems: 6,
  effectiveTrials: 6.5,
  alpha: 6,
  beta: 2.5,
  posteriorMean: 0.71,
  probabilityBest: 0.82,
  lowData: false,
  fatigued: false,
  ...overrides,
});

const next: NextTests = {
  status: 'ok',
  note: 'n',
  generatedAt: '2026-12-02T03:00:00.000Z',
  week: '2026-11-30',
  halfLifeWeeks: 6,
  rule: { explorationShare: 0.2, lowDataTrials: 3, minTrials: 10, maturityDays: 7 },
  trials: 16,
  slots: [
    {
      slot: 1,
      format: { value: 'reel_script', mode: 'exploit' },
      hookType: { value: 'question', mode: 'exploit' },
    },
    {
      slot: 2,
      format: { value: 'story', mode: 'explore' },
      hookType: { value: 'myth', mode: 'explore' },
    },
  ],
  families: {
    format: {
      trials: 16,
      effectiveTrials: 12.4,
      arms: [arm('reel_script'), arm('story', { items: 0, lowData: true, probabilityBest: 0.18 })],
    },
    hookType: {
      trials: 12,
      effectiveTrials: 9,
      arms: [arm('question'), arm('myth', { fatigued: true, probabilityBest: 0 })],
    },
  },
};

const found: WinningExamples = {
  status: 'ok',
  rankedBy: 'similarity_and_leads',
  note: 'n',
  generatedAt: '2026-12-02T03:00:00.000Z',
  halfLifeWeeks: 6,
  includeComebacks: false,
  sample: {
    publishedItems: 30,
    embeddedItems: 28,
    attributedItems: 14,
    minAttributedItems: 10,
    candidates: 20,
    excludedAsStale: 2,
  },
  examples: [
    {
      itemId: '0193a000-0000-7000-8000-0000000000e1',
      title: 'นอนไม่หลับ ลองซาวด์บาธ',
      hook: 'คืนนี้นอนหลับได้ไหม?',
      hookType: 'question',
      format: 'reel_script',
      channel: 'tiktok',
      audience: 'b2c',
      goal: 'line_add',
      bodyExcerpt: 'ฉากแรก: เตียงนอนตอนตีสอง',
      bodyTruncated: true,
      publishedOn: '2026-11-20',
      similarity: 0.91,
      leads: 7,
      sessions: 120,
      decayedLeads: 6.1,
      score: 0.93,
      comeback: false,
      fatigued: [],
      fadedTrends: [],
    },
    {
      itemId: '0193a000-0000-7000-8000-0000000000e2',
      title: 'เสียงฝนช่วยนอน',
      format: 'caption',
      channel: 'instagram',
      audience: 'b2c',
      bodyExcerpt: 'สั้น',
      bodyTruncated: false,
      publishedOn: '2026-09-01',
      similarity: 0.8,
      leads: 20,
      sessions: 300,
      decayedLeads: 4,
      score: 0.7,
      comeback: true,
      fatigued: [{ dimension: 'hookType', value: 'myth' }],
      fadedTrends: [{ signalId: '0193a000-0000-7000-8000-0000000000f1', topic: 'เสียงฝน' }],
    },
  ],
};

describe('NextTestsView', () => {
  it('shows each slot with its pick and whether it exploits or explores', () => {
    render(<NextTestsView next={next} />);
    const [slotTable] = screen.getAllByRole('table');
    if (slotTable === undefined) throw new Error('no slot table');
    const slots = within(slotTable).getAllByRole('row');
    expect(slots[1]?.textContent).toContain('ใช้สิ่งที่ได้ผล');
    expect(slots[2]?.textContent).toContain('ลองของใหม่');
    expect(screen.getByText(/สัปดาห์นี้ 1 ช่อง/)).toBeDefined();
    expect(screen.getByText(/อย่างน้อย 20%/)).toBeDefined();
    expect(screen.queryByText(/ข้อมูลยังไม่พอ/)).toBeNull();
  });

  it('shows the sample size of every arm, with little-data and fatigue flags', () => {
    render(<NextTestsView next={next} />);
    expect(screen.getByText('รูปแบบ (16 ชิ้น)')).toBeDefined();
    expect(screen.getByText('ประเภทฮุก (12 ชิ้น)')).toBeDefined();
    expect(screen.getByText('ข้อมูลน้อย')).toBeDefined();
    expect(screen.getByText('คนเริ่มเบื่อ')).toBeDefined();
    expect(screen.getAllByText('82%').length).toBeGreaterThan(0);
  });

  it('says plainly when there is not enough data yet', () => {
    render(<NextTestsView next={{ ...next, status: 'not_enough_data', trials: 3 }} />);
    expect(screen.getByText(/ข้อมูลยังไม่พอ: มีชิ้นที่เผยแพร่และนับได้ 3 จาก 10/)).toBeDefined();
  });
});

describe('WinningExamplesView', () => {
  const href = (id: string) => `/content/${id}`;

  it('lists the examples with their evidence and links, flagging comebacks', () => {
    render(<WinningExamplesView found={found} itemHref={href} />);
    const link = screen.getByRole('link', { name: 'นอนไม่หลับ ลองซาวด์บาธ' });
    expect(link.getAttribute('href')).toBe('/content/0193a000-0000-7000-8000-0000000000e1');
    expect(screen.getByText(/คืนนี้นอนหลับได้ไหม/)).toBeDefined();
    expect(screen.getByText(/ลีด 7 · เซสชัน 120/)).toBeDefined();
    expect(screen.getByText(/หัวข้อใกล้ 91%/)).toBeDefined();
    expect(screen.getByText('ฉากแรก: เตียงนอนตอนตีสอง…')).toBeDefined();
    expect(screen.getByText('ลองกลับมาใช้ (เคยหยุดได้ผล)')).toBeDefined();
    expect(screen.getByText(/เทรนด์ "เสียงฝน" หมดกระแสแล้ว/)).toBeDefined();
    expect(screen.getByText(/ไม่แสดง 2 ชิ้น/)).toBeDefined();
  });

  it('explains every status in words', () => {
    expect(examplesNote(found)).toMatch(/จาก 20 ชิ้นที่หัวข้อใกล้ที่สุด/);
    expect(examplesNote({ ...found, status: 'not_enough_data' })).toMatch(
      /ข้อมูลยังไม่พอ: มีชิ้นที่วัดผลได้ 14 จาก 10/,
    );
    expect(
      examplesNote({
        ...found,
        status: 'not_enough_data',
        sample: { ...found.sample, embeddedItems: 0 },
      }),
    ).toMatch(/ยังไม่ถูกเตรียมสำหรับค้น/);
    expect(examplesNote({ ...found, status: 'embeddings_not_configured' })).toMatch(
      /ยังไม่ได้ตั้งค่า embedding/,
    );
  });

  it('shows an empty state, or only the note when embeddings are not configured', () => {
    render(
      <WinningExamplesView
        found={{ ...found, status: 'not_enough_data', examples: [] }}
        itemHref={href}
      />,
    );
    expect(screen.getByText('ยังไม่มีตัวอย่างสำหรับหัวข้อนี้')).toBeDefined();
    cleanup();
    render(
      <WinningExamplesView
        found={{
          ...found,
          status: 'embeddings_not_configured',
          examples: [],
          sample: { ...found.sample, excludedAsStale: 0 },
        }}
        itemHref={href}
      />,
    );
    expect(screen.queryByText('ยังไม่มีตัวอย่างสำหรับหัวข้อนี้')).toBeNull();
    expect(screen.getByText(/ยังไม่ได้ตั้งค่า embedding/)).toBeDefined();
  });
});

describe('ExampleLookupForm', () => {
  it('is a GET form that keeps the last brief', () => {
    const { container } = render(
      <ExampleLookupForm
        brief={{ topic: 'นอน', format: 'story', goal: 'line_add' }}
        formats={['caption', 'story']}
        goals={['line_add', 'awareness']}
      />,
    );
    expect(container.querySelector('form')?.getAttribute('method')).toBe('get');
    expect(screen.getByLabelText<HTMLInputElement>('หัวข้อที่จะเขียน').value).toBe('นอน');
    expect(screen.getByLabelText<HTMLSelectElement>('รูปแบบ (ไม่บังคับ)').value).toBe('story');
    expect(screen.getByLabelText<HTMLSelectElement>('เป้าหมายลีด (ไม่บังคับ)').value).toBe('line_add');
    cleanup();
    render(<ExampleLookupForm brief={undefined} formats={['caption']} goals={['line_add']} />);
    expect(screen.getByLabelText<HTMLSelectElement>('รูปแบบ (ไม่บังคับ)').value).toBe('');
  });
});
