// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductionJob } from '../server/api/content-production-client';
import { isOpen, LearnedView, QueueSummary, WorkStatus, workTitle } from './production';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const AT = '2026-12-18T03:00:00.000Z';
const after = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000);
const NOW = after(10);
const job = (over: Partial<ProductionJob> = {}): ProductionJob => ({
  id: 'j1',
  brandId: 'b',
  itemId: 'i1',
  kind: 'make',
  status: 'queued',
  attempt: 0,
  steps: [],
  requestedAt: AT,
  ...over,
});
const steps = [
  { at: '2026-12-18T03:05:00.000Z', note: 'ดูผลโพสต์เก่า' },
  { at: '2026-12-18T03:20:00.000Z', note: 'สำรวจคู่แข่ง' },
];

describe('workTitle', () => {
  it('says what Claude does, for each kind of order', () => {
    expect(workTitle(job())).toBe('รอ Claude มารับงาน');
    expect(workTitle(job({ status: 'working', kind: 'ideas' }))).toBe('Claude กำลังคิดคอนเทนต์ใหม่');
    expect(workTitle(job({ status: 'working', kind: 'fix' }))).toBe('Claude กำลังแก้ชิ้นนี้');
    expect(workTitle(job({ status: 'blocked' }))).toBe('Claude ทำต่อไม่ได้');
  });

  it('knows which orders still run', () => {
    const open = (status: ProductionJob['status']) => isOpen(job({ status }));
    expect([open('queued'), open('working'), open('blocked'), open('done')]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(isOpen(null)).toBe(false);
  });
});

describe('WorkStatus', () => {
  it('lists what was done, with Thai times', () => {
    render(<WorkStatus job={job({ status: 'working', takenAt: AT, steps })} now={NOW} />);
    const done = screen.getAllByRole('listitem').map((line) => line.textContent);
    expect(done).toEqual(['10:05ดูผลโพสต์เก่า', '10:20สำรวจคู่แข่ง']);
  });

  it('shows the idea Claude chose, once there is one', () => {
    const look = { ground: '#fbe571', typeface: 'Mono', motion: 'prints', opening: 'a receipt' };
    const plan = {
      format: 'thing from life',
      message: 'สีเจล 750',
      idea: 'ใบเสร็จที่พิมพ์แล้วหยุดที่ 750',
      rejected: ['ก', 'ข'],
      look,
      material: ['รูปของร้าน'],
      facts: [],
    };
    render(<WorkStatus job={job({ status: 'working', plan, steps })} now={NOW} />);
    expect(screen.getByText('ใบเสร็จที่พิมพ์แล้วหยุดที่ 750')).toBeTruthy();
  });

  it('names the style the piece is made in, and none for ideas', () => {
    render(<WorkStatus job={job({ style: 'cutout-poster' })} now={NOW} />);
    expect(screen.getByText('สไตล์:').parentElement?.textContent).toBe('สไตล์: Cutout Poster');
    cleanup();
    render(<WorkStatus job={job({ kind: 'ideas' })} now={NOW} />);
    expect(screen.queryByText(/สไตล์/)).toBeNull();
  });

  it('says it started before the first report', () => {
    render(<WorkStatus job={job({ status: 'working', takenAt: AT })} now={NOW} />);
    expect(screen.getByText(/รับงานแล้วเมื่อ 10:00/)).toBeTruthy();
  });

  it('warns when nobody came for too long', () => {
    render(<WorkStatus job={job()} now={NOW} />);
    expect(screen.getByText(/ภายในครึ่งชั่วโมง/)).toBeTruthy();
    cleanup();
    render(<WorkStatus job={job()} now={after(46)} />);
    expect(screen.getByText(/แอป Claude อาจปิดอยู่/)).toBeTruthy();
  });

  it('shows what is missing, and what was done before it stopped', () => {
    render(<WorkStatus job={job({ status: 'blocked', note: 'ไม่มีรูปงานจริง', steps })} now={NOW} />);
    expect(screen.getByRole('alert').textContent).toBe('ไม่มีรูปงานจริง');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
});

describe('QueueSummary', () => {
  const show = (jobs: readonly ProductionJob[], now = NOW) =>
    render(
      <QueueSummary
        jobs={jobs}
        titleOf={(id) => (id === 'i1' ? 'เล็บสุภาพ' : undefined)}
        base="/content"
        now={now}
      />,
    );

  it('is not there when nothing is ordered', () => {
    expect(show([]).container.innerHTML).toBe('');
  });

  it('links to the work and counts what waits', () => {
    const { itemId: _none, ...brandJob } = job({ id: 'j2', kind: 'ideas', status: 'working' });
    show([
      job({ status: 'blocked', note: 'ไม่มีรูปงานจริง' }),
      brandJob,
      job({ id: 'j3' }),
      job({ id: 'j4' }),
    ]);
    expect(
      screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Claude ทำต่อไม่ได้: เล็บสุภาพ', '/content/i1'],
      ['Claude กำลังคิดคอนเทนต์ใหม่', '/content/new'],
    ]);
    expect(screen.getByText('ไม่มีรูปงานจริง')).toBeTruthy();
    expect(screen.getByText('รอ Claude มารับ 2 งาน')).toBeTruthy();
  });

  it('says when the queue stands still', () => {
    show([job()], after(60));
    expect(screen.getByText(/นานกว่าปกติ/)).toBeTruthy();
  });
});

describe('LearnedView', () => {
  it('leaves out what there is nothing to say about', () => {
    render(<LearnedView learned={{ worked: ['คลิปก่อนและหลัง'], notWorked: [], gaps: ['โฆษณา'] }} />);
    expect(screen.getAllByRole('heading').map((title) => title.textContent)).toEqual([
      'ที่ได้ผลดี',
      'ข้อมูลที่ยังขาด',
    ]);
  });
});
