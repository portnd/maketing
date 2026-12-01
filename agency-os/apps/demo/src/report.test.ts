import { describe, expect, it } from 'vitest';
import { escapeHtml, formatBaht, formatUsd, renderReport, type DemoReport } from './report.js';

const base: DemoReport = {
  brandName: 'Sonora <Studio>',
  generatedAt: new Date('2026-12-01T05:00:00.000Z'),
  mode: { claude: 'skipped', embeddingModel: 'local-hash-v1', embeddingProvider: 'local' },
  documents: [
    {
      title: 'บริการ',
      kind: 'service_doc',
      charCount: 1234,
      chunkCount: 2,
      status: 'embedded',
      embeddingModel: 'local-hash-v1',
    },
    { title: 'FAQ', kind: 'faq', charCount: 10, chunkCount: 1, status: 'pending' },
  ],
  searches: [
    {
      question: 'ราคา?',
      hits: [
        { documentTitle: 'บริการ', score: 0.81234, content: 'x'.repeat(300) },
        { documentTitle: 'FAQ', score: 0.5, content: 'short answer' },
      ],
    },
    { question: 'ไม่มีผล', hits: [] },
    { question: 'ล้มเหลว', error: 'DEPENDENCY_UNAVAILABLE', hits: [] },
  ],
  costs: [],
  audit: [{ action: 'brand.created', count: 1 }],
  budget: { capMicros: 3_000_000n, spentMicros: 0n },
  errors: [],
};

const live: DemoReport = {
  ...base,
  mode: { claude: 'live', embeddingModel: 'voyage-4', embeddingProvider: 'voyage' },
  profile: {
    version: 1,
    status: 'approved',
    approvedBy: 'Creative Director',
    costMicros: 81_234n,
    profile: {
      identity: { name: 'Sonora', tagline: 'ฟัง', positioning: 'Sound baths in Bangkok' },
      voice: {
        traits: ['อบอุ่น'],
        formality: 'friendly',
        preferredTerms: [],
        avoidTerms: ['รักษา'],
        languages: ['th'],
      },
      offers: [
        {
          name: 'Home',
          audience: 'b2c',
          description: 'At home',
          price: { amountMinor: 350_000, currency: 'THB', unit: 'session' },
        },
        { name: 'Class', audience: 'b2c', description: 'Studio' },
      ],
      audiences: [{ name: 'HR', description: 'Wellbeing' }],
      serviceAreas: [],
      guardrails: { prohibitedClaims: ['รักษาโรค'], requiredDisclaimers: [] },
    },
  },
  answers: [
    {
      question: 'ราคา?',
      answer: '3,500 บาทค่ะ',
      needsHuman: false,
      handoffReason: null,
      citations: ['บริการ'],
      costMicros: 2_000n,
    },
    {
      question: 'จองให้หน่อย',
      answer: 'ทีมงานจะติดต่อกลับ',
      needsHuman: true,
      handoffReason: 'booking',
      citations: [],
      costMicros: 1_500n,
    },
  ],
  claims: [
    { copy: 'ผ่อนคลาย', verdict: 'pass', violations: [], costMicros: 1_000n },
    {
      copy: '<script>alert(1)</script> รักษาโรค',
      verdict: 'fail',
      violations: [{ quote: 'รักษาโรค', category: 'medical_cure', explanation: 'claims a cure' }],
      costMicros: 1_000n,
    },
  ],
  costs: [
    {
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      referenceType: 'agent_call',
      requests: 3,
      tokens: 4200,
      amountMicros: 12_345n,
    },
  ],
  budget: { capMicros: 3_000_000n, spentMicros: 12_345n },
  errors: [{ step: 'answer', code: 'MODEL_REFUSED' }],
};

describe('escapeHtml', () => {
  it('escapes every HTML-significant character', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
  });
});

describe('formatUsd', () => {
  it.each([
    [0n, 'USD 0.0000'],
    [12_345n, 'USD 0.0123'],
    [12_350n, 'USD 0.0124'],
    [3_000_000n, 'USD 3.0000'],
    [-1_500n, 'USD -0.0015'],
  ])('formats %d micro-USD as %s', (micros, text) => {
    expect(formatUsd(micros)).toBe(text);
  });
});

describe('formatBaht', () => {
  it('formats satang as baht with separators', () => {
    expect(formatBaht(1_500_000)).toBe('฿15,000');
    expect(formatBaht(150)).toBe('฿1.5');
  });
});

describe('renderReport', () => {
  it('renders an offline run with model sections marked as skipped', () => {
    const html = renderReport(base);
    expect(html).toContain('Sonora &lt;Studio&gt;');
    expect(html).toContain('Claude: ข้าม (ไม่มี ANTHROPIC_API_KEY)');
    expect(html).toContain('local-hash-v1 (offline, สำหรับ demo เท่านั้น)');
    expect(html.match(/ANTHROPIC_API_KEY<\/code> จึงยังไม่ได้รัน/g)).toHaveLength(3);
    expect(html.match(/ไม่พบเนื้อหาที่เกี่ยวข้อง/g)).toHaveLength(1);
    expect(html).toContain('<li class="bad">ค้นหาไม่สำเร็จ (DEPENDENCY_UNAVAILABLE)</li>');
    expect(html).toContain('similarity 0.812');
    expect(html).toContain(`${'x'.repeat(220)}…`);
    expect(html).toContain('<div class="snippet">short answer</div>');
    expect(html).toContain('ไม่มีค่าใช้จ่าย');
    expect(html).not.toContain('ขั้นตอนที่ล้มเหลว');
    expect(html).not.toContain('<script');
  });

  it('renders a profile without a tagline and a handoff without a reason', () => {
    const profile = live.profile;
    if (profile === undefined) throw new Error('fixture has a profile');
    const html = renderReport({
      ...live,
      profile: {
        ...profile,
        profile: { ...profile.profile, identity: { name: 'Sonora', positioning: 'Sound baths' } },
      },
      answers: [
        {
          question: 'q',
          answer: 'a',
          needsHuman: true,
          handoffReason: null,
          citations: [],
          costMicros: 0n,
        },
      ],
    });
    expect(html).toContain('<p><strong>Sonora</strong></p>');
    expect(html).toContain('ส่งต่อทีมงาน</span>  ·');
  });

  it('renders a live run with profile, answers, claims, costs and errors', () => {
    const html = renderReport(live);
    expect(html).toContain('Claude: เรียกโมเดลจริง');
    expect(html).toContain('voyage-4 (Voyage AI)');
    expect(html).toContain('อนุมัติโดยคน</strong> (Creative Director)');
    expect(html).toContain('฿3,500 / session');
    expect(html).toContain('<strong>Sonora</strong> — ฟัง');
    expect(html).toContain('ตอบได้เอง');
    expect(html).toContain('ส่งต่อทีมงาน</span> booking');
    expect(html).toContain('⛔ ต้องแก้ก่อนเผยแพร่');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('medical_cure');
    expect(html).toContain('USD 0.0123');
    expect(html).toContain('answer: MODEL_REFUSED');
    expect(html).not.toContain('จึงยังไม่ได้รัน');
  });
});
