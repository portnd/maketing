import { describe, expect, it } from 'vitest';
import { dossier, plannerMark } from '../../../test/launch-fixtures';
import { dossierCsv, dossierFileName, dossierMarkdown } from './dossier-export';

describe('dossier Markdown', () => {
  it('writes every section with the check table', () => {
    const text = dossierMarkdown(dossier());
    for (const heading of [
      '# Research Dossier',
      '## ด่านคุณภาพ',
      '## ขอบเขตงานวิจัย',
      '## กลุ่มลูกค้า',
      '## ข้อค้นพบ',
      '## คีย์เวิร์ด',
      '## ช่องว่างจากคู่แข่ง',
      '## หัวข้อคอนเทนต์',
      '## GEO baseline',
      '## ความเร็วเว็บเดิม',
    ]) {
      expect(text).toContain(heading);
    }
    expect(text).toContain(
      '| คีย์เวิร์ด ≥ 150 คำ พร้อม intent | ไม่ผ่าน | Needs at least 150 keywords with intent |',
    );
    expect(text).toContain('ยังไม่ผ่านด่านคุณภาพ');
    expect(text).toContain('- B2B: ฝ่าย HR (b2b_quote)');
    expect(text).toContain('| 28 วัน | 400 | 20 | 90 | 4 | 7 |');
    expect(text).toContain('ห้ามใช้: อ้างภาวะสุขภาพ (มุมทดแทน: พักผ่อนอย่างลึก)');
    expect(text).toContain('- ChatGPT: 1 คำตอบ, ถูกพูดถึง 100.0%');
    expect(text).toContain('2026-12-02 · Performance 71 · LCP 3100 ms');
  });

  it('prints each keyword volume, marking one from an approved Planner export', () => {
    const base = dossier();
    const text = dossierMarkdown({
      ...base,
      keywords: base.keywords.map((row, index) =>
        index === 0
          ? {
              ...row,
              source: 'keyword_planner',
              volume: { min: 1000, max: 10000, source: 'keyword_planner' },
              plannerExport: { ...plannerMark(), label: 'TH | ธ.ค.' },
            }
          : row,
      ),
    });
    expect(text).toContain('| คำค้น | Intent | กลุ่ม | แหล่ง | ปริมาณค้นหา | อันดับ |');
    expect(text).toContain(
      '| ซาวด์บาธ ราคา | เปรียบเทียบ | price | Keyword Planner | Planner (export): 1K – 10K · TH \\| ธ.ค. · ส่งออกเมื่อ 2026-12-01 | 12.3 |',
    );
    expect(text).toContain('| 100–1000 (Claude บันทึก (มีหลักฐาน)) | - |');
    expect(dossierMarkdown(base)).toContain('| price | Search Console | - | 12.3 |');
  });

  it('neutralises pipes, line breaks and markup in text from outside', () => {
    const base = dossier();
    const text = dossierMarkdown({
      ...base,
      findings: [
        { ...base.findings[0], statement: 'a | b\n<img src=x>' } as (typeof base.findings)[number],
      ],
      keywords: [{ ...base.keywords[0], query: 'q|<b>' } as (typeof base.keywords)[number]],
    });
    expect(text).toContain('- a \\| b &lt;img src=x&gt; (มีหลักฐานรองรับ)');
    expect(text).toContain('| q\\|&lt;b&gt; |');
    expect(text).not.toContain('<img');
  });

  it('escapes backslashes so an escaped pipe in the input cannot split a cell', () => {
    const base = dossier();
    const text = dossierMarkdown({
      ...base,
      keywords: [{ ...base.keywords[0], query: 'a\\|b c\\d' } as (typeof base.keywords)[number]],
    });
    expect(text).toContain('| a\\\\\\|b c\\\\d |');
  });

  it('writes a dossier without a research scope or a run', () => {
    const base = dossier({ passed: true, scope: null });
    expect(dossierMarkdown(base)).toContain('ยังไม่มีขอบเขตงานวิจัย');
    expect(dossierMarkdown(base)).toContain('ผ่านด่านคุณภาพทุกข้อ');
    expect(dossierMarkdown({ ...base, performance: { run: null, waiver: null } })).toContain(
      'ยังไม่ได้วัด',
    );
    expect(dossierMarkdown({ ...base, performance: { run: null, waiver: 'ไม่มี | เว็บ' } })).toContain(
      'ยกเว้น: ไม่มี \\| เว็บ',
    );
    const run = dossier().performance.run;
    if (run === null) throw new Error('fixture');
    const noLab = dossierMarkdown({
      ...base,
      performance: { run: { ...run, lab: { ...run.lab, lcpMs: null } }, waiver: null },
    });
    expect(noLab).toContain('LCP -');
    const noSite = dossier();
    if (noSite.scope === null) throw new Error('fixture');
    expect(
      dossierMarkdown({ ...noSite, scope: { ...noSite.scope, currentSiteUrl: null } }),
    ).toContain('- เว็บเดิม: ยังไม่มี');
    const plain = dossier();
    expect(
      dossierMarkdown({
        ...plain,
        opportunities: plain.opportunities.map((row) => ({ ...row, alternativeAngle: null })),
        keywords: plain.keywords.map((row) => ({ ...row, ranking: null })),
        geo: { ...plain.geo, summary: { ...plain.geo.summary, mentionRate: null } },
      }),
    ).toContain('ห้ามใช้: อ้างภาวะสุขภาพ |');
  });
});

describe('dossier CSV', () => {
  it('writes checks, opportunities and keywords as one sheet, guarding formulas', () => {
    const csv = dossierCsv(dossier());
    const rows = csv.replaceAll('﻿', '').trimEnd().split('\r\n');
    expect(rows[0]).toBe('"ส่วน","รายการ","ผล / intent","คะแนน / อันดับ","รายละเอียด"');
    expect(rows[1]).toBe(
      '"ด่านคุณภาพ","มีขอบเขตงานวิจัยครบ","ผ่าน","","The scope has goals, audiences and a baseline"',
    );
    expect(csv).toContain('"หัวข้อคอนเทนต์","ซาวด์บาธที่บ้าน ราคาเท่าไหร่","เปรียบเทียบ","36","ใช้ได้"');
    // A title starting with "=" is shown as text, never run as a formula.
    expect(csv).toContain(`"'=ซาวด์บาธรักษาโรคนอนไม่หลับ"`);
    expect(csv).toContain('"คีย์เวิร์ด","ซาวด์บาธ ราคา","เปรียบเทียบ","12.3","price"');
    expect(csv).toContain('"คีย์เวิร์ด","ซาวด์บาธ นอนไม่หลับ","ท้องถิ่น","","price"');
    expect(rows).toHaveLength(1 + 2 + 2 + 2);
  });

  it('suffixes the Planner (export) marking to a keyword whose volume comes from an export', () => {
    const base = dossier();
    const csv = dossierCsv({
      ...base,
      keywords: base.keywords.map((row, index) =>
        index === 0 ? { ...row, plannerExport: { ...plannerMark(), label: '=SUM(A1)' } } : row,
      ),
    });
    expect(csv).toContain(
      '"คีย์เวิร์ด","ซาวด์บาธ ราคา","เปรียบเทียบ","12.3","price · Planner (export): 1K – 10K · =SUM(A1) · ส่งออกเมื่อ 2026-12-01"',
    );
  });

  it('names the files by date with safe characters only', () => {
    expect(dossierFileName(dossier(), 'csv')).toBe('research-dossier_2026-12-03.csv');
    expect(dossierFileName(dossier({ generatedAt: '2026"12\n03' }), 'md')).toBe(
      'research-dossier_20261203.md',
    );
  });
});
