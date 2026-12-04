// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Evidence, Finding, Persona, PersonaLeads } from '../server/api/insight-client';
import {
  audienceLabel,
  evidenceMethodLabel,
  evidenceSourceLabel,
  findingKindLabel,
  leadGoalLabel,
  personaStatusLabel,
} from './insight-labels';
import {
  EvidenceList,
  FindingList,
  PersonaCards,
  PersonaLeadsTable,
  StrengthBadge,
} from './insight-view';

afterEach(cleanup);

const B = '01938f3e-0000-7000-8000-000000000002';

function evidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    id: '01938f3e-0000-7000-8000-0000000000e1',
    brandId: B,
    sourceType: 'pantip',
    method: 'chat_web',
    sourceUrl: 'https://pantip.com/topic/42424242',
    excerpt: 'คนถามว่าซาวด์บาธที่บ้านปลอดภัยไหม',
    redactedItems: 0,
    observedOn: '2026-12-01',
    recordedBy: { type: 'user', id: 'u1' },
    createdAt: '2026-12-02T03:00:00.000Z',
    ...overrides,
  };
}

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: '01938f3e-0000-7000-8000-0000000000e2',
    brandId: B,
    kind: 'objection',
    audience: 'b2c',
    statement: 'กังวลเรื่องความปลอดภัยเมื่อมีคนมาที่บ้าน',
    evidenceIds: ['01938f3e-0000-7000-8000-0000000000e1'],
    strength: { evidence: 3, sourceTypes: 2, newestObservedOn: '2026-12-01', label: 'supported' },
    createdBy: { type: 'user', id: 'u1' },
    createdAt: '2026-12-02T03:00:00.000Z',
    ...overrides,
  };
}

function persona(overrides: Partial<Persona> = {}): Persona {
  return {
    id: '01938f3e-0000-7000-8000-0000000000e3',
    brandId: B,
    name: 'คนทำงานที่อยากพักผ่อนที่บ้าน',
    audience: 'b2c',
    description: 'ทำงานหนัก\nอยากพักผ่อนอย่างลึก',
    leadGoal: 'booking_request',
    cta: 'จองเซสชันที่บ้าน',
    findingIds: ['01938f3e-0000-7000-8000-0000000000e2'],
    status: 'pending_confirmation',
    strength: { evidence: 3, sourceTypes: 2, newestObservedOn: '2026-12-01', label: 'supported' },
    freshUntil: '2027-01-26',
    findings: [finding()],
    createdBy: { type: 'agent', id: 'claude' },
    createdAt: '2026-12-02T03:00:00.000Z',
    updatedAt: '2026-12-02T03:00:00.000Z',
    ...overrides,
  };
}

describe('insight labels', () => {
  it('names enums in Thai and passes unknown values through', () => {
    expect(evidenceSourceLabel('pantip')).toBe('Pantip');
    expect(evidenceSourceLabel('martian')).toBe('martian');
    expect(evidenceMethodLabel('chat_web')).toBe('อ่านหน้าสาธารณะทีละหน้า');
    expect(findingKindLabel('pain_point')).toBe('ปัญหา');
    expect(personaStatusLabel('stale')).toBe('ข้อมูลเก่า ต้องยืนยันใหม่');
    expect(leadGoalLabel('b2b_quote')).toBe('ขอใบเสนอราคา (องค์กร)');
    expect(leadGoalLabel('quote_request')).toBe('ขอใบเสนอราคา');
    expect(audienceLabel('b2b')).toBe('องค์กร (B2B)');
    expect(audienceLabel('b2c')).toBe('บุคคล (B2C)');
    expect(audienceLabel('x')).toBe('x');
  });
});

describe('StrengthBadge', () => {
  it('labels supported and weak with their counts', () => {
    render(<StrengthBadge strength={{ evidence: 3, sourceTypes: 2, label: 'supported' }} />);
    expect(screen.getByText(/มีหลักฐานรองรับ/u).textContent).toContain('หลักฐาน 3 ชิ้น จาก 2 แหล่ง');
    cleanup();
    render(<StrengthBadge strength={{ evidence: 1, sourceTypes: 1, label: 'weak' }} />);
    expect(screen.getByText(/อ่อน \(สมมติฐาน\)/u)).toBeTruthy();
  });
});

describe('EvidenceList', () => {
  it('shows each observation with its source, link or dataset, and metric', () => {
    const { sourceUrl: _dropped, ...unsourced } = evidence();
    const owned: Evidence = {
      ...unsourced,
      id: '01938f3e-0000-7000-8000-0000000000f1',
      sourceType: 'search_console',
      method: 'first_party',
      dataset: 'Search Console 90 วัน',
      metric: { label: 'impressions', value: 1200 },
    };
    render(<EvidenceList evidence={[evidence({ redactedItems: 1 }), owned]} />);
    const link = screen.getByRole('link', { name: 'https://pantip.com/topic/42424242' });
    expect(link.getAttribute('rel')).toContain('nofollow');
    expect(screen.getByText('(ลบข้อมูลส่วนบุคคล 1 จุด)')).toBeTruthy();
    expect(screen.getByText('Search Console 90 วัน')).toBeTruthy();
    expect(screen.getByText('impressions: 1,200')).toBeTruthy();
  });

  it('explains how evidence arrives when there is none', () => {
    render(<EvidenceList evidence={[]} />);
    expect(screen.getByText(/research_audiences/u)).toBeTruthy();
  });
});

describe('FindingList', () => {
  it('shows the kind, audience, statement and a weak label', () => {
    render(
      <FindingList
        findings={[
          finding(),
          finding({
            id: '01938f3e-0000-7000-8000-0000000000f2',
            kind: 'language',
            statement: 'เรียกว่า “พักใจ”',
            strength: { evidence: 1, sourceTypes: 1, label: 'weak' },
          }),
        ]}
      />,
    );
    expect(screen.getByText('ข้อกังวล')).toBeTruthy();
    expect(screen.getByText('คำที่ใช้จริง')).toBeTruthy();
    expect(screen.getByText(/อ่อน \(สมมติฐาน\)/u)).toBeTruthy();
    expect(screen.getByText('หลักฐานล่าสุด 1 ธ.ค. 2569', { exact: false })).toBeTruthy();
  });

  it('says when there are no findings', () => {
    render(<FindingList findings={[]} />);
    expect(screen.getByText('ยังไม่มีข้อค้นพบ')).toBeTruthy();
  });
});

describe('PersonaCards', () => {
  it('groups personas and passes actions to the right groups', () => {
    render(
      <PersonaCards
        personas={[
          persona(),
          persona({
            id: '01938f3e-0000-7000-8000-0000000000e4',
            name: 'HR ที่ดูแล wellbeing',
            audience: 'b2b',
            leadGoal: 'b2b_quote',
            status: 'confirmed',
            lastConfirmedAt: '2026-12-02T04:00:00.000Z',
          }),
          persona({
            id: '01938f3e-0000-7000-8000-0000000000e5',
            name: 'กลุ่มเก่า',
            status: 'stale',
            staleSince: '2027-02-01T03:30:00.000Z',
          }),
          persona({ id: '01938f3e-0000-7000-8000-0000000000e6', name: 'ร่างใหม่', status: 'draft' }),
          persona({
            id: '01938f3e-0000-7000-8000-0000000000e7',
            name: 'เลิกแล้ว',
            status: 'retired',
          }),
        ]}
        decide={(p) => <button type="button">ตัดสิน {p.name}</button>}
        retire={(p) => <button type="button">เลิกใช้ {p.name}</button>}
      />,
    );
    expect(screen.getByRole('heading', { name: 'รอยืนยัน' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ตัดสิน คนทำงานที่อยากพักผ่อนที่บ้าน' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เลิกใช้ HR ที่ดูแล wellbeing' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เลิกใช้ กลุ่มเก่า' })).toBeTruthy();
    expect(screen.getByText(/คอนเทนต์ใหม่ใช้ไม่ได้จนกว่า/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'เลิกใช้ เลิกแล้ว' })).toBeNull();
    expect(screen.getByText('ประวัติ: ไม่ยืนยันและเลิกใช้แล้ว (1)')).toBeTruthy();
    const card = document.getElementById('persona-01938f3e-0000-7000-8000-0000000000e4');
    if (card === null) throw new Error('the confirmed persona card is missing');
    expect(within(card).getByText('องค์กร (B2B)')).toBeTruthy();
    expect(within(card).getByText(/ยืนยันล่าสุด/u)).toBeTruthy();
  });

  it('says personas need a person to confirm when there are none', () => {
    render(<PersonaCards personas={[]} />);
    expect(screen.getByText(/ต้องมีคนยืนยันก่อนใช้/u)).toBeTruthy();
  });
});

describe('PersonaLeadsTable', () => {
  const leads: PersonaLeads = {
    from: '2026-09-04',
    to: '2026-12-02',
    attributionDays: 30,
    personas: [
      {
        personaId: '01938f3e-0000-7000-8000-0000000000e3',
        name: 'คนทำงานที่อยากพักผ่อนที่บ้าน',
        status: 'confirmed',
        items: 2,
        sessions: 1400,
        keyEvents: 3,
        metaLeads: 2,
        leads: 5,
      },
    ],
  };

  it('shows each persona’s items, sessions and leads', () => {
    render(<PersonaLeadsTable leads={leads} />);
    const cells = screen.getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toContain('1,400');
    expect(cells.at(-1)).toBe('5');
    expect(screen.getByText(/นับผล 30 วันหลังเผยแพร่/u)).toBeTruthy();
  });

  it('says when there are no personas yet', () => {
    render(<PersonaLeadsTable leads={{ ...leads, personas: [] }} />);
    expect(screen.getByText(/ยังไม่มีลีดแยกตามกลุ่ม/u)).toBeTruthy();
  });
});
