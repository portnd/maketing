import type { Dossier } from '../api/research-client';
import { csvDocument } from '../csv';
import {
  assistantLabel,
  checkLabel,
  coverageLabel,
  exclusionLabel,
  intentLabel,
  keywordSourceLabel,
  plannerExportNote,
} from '../../ui/launch-labels';

/**
 * The brand Research Dossier as files for the client (ADR 0044, ADR 0047): Markdown for reading and sharing,
 * CSV for spreadsheets. Both are rendered here from the API's JSON, so the console never trusts
 * the text inside them: Markdown cells have pipes, line breaks and angle brackets neutralised,
 * CSV cells get the formula-injection guard of `csvDocument`.
 */

/**
 * What each character that could break a Markdown table cell or start HTML becomes. The
 * backslash is escaped too, or a `\|` in the input would turn into an escaped backslash followed
 * by a bare pipe that splits the cell.
 */
const MARKDOWN_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\\\',
  '|': '\\|',
  '<': '&lt;',
  '>': '&gt;',
};

/** One line of text, safe in a Markdown table cell or list item. */
function md(value: string): string {
  return value
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/[\\|<>]/g, (char) => MARKDOWN_ESCAPES[char] ?? char)
    .trim();
}

const pct = (value: number | null): string =>
  value === null ? '-' : `${(value * 100).toFixed(1)}%`;

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(md).join(' | ')} |`),
  ];
}

type DossierKeyword = Dossier['keywords'][number];

/**
 * A keyword's volume for the files: the range and its source, or the "Planner (export)" marking
 * with the text exactly as Planner showed it, the label and the export day (ADR 0045).
 */
function volumeText(keyword: DossierKeyword): string {
  if (keyword.plannerExport) return plannerExportNote(keyword.plannerExport);
  if (keyword.volume === null) return '-';
  return `${String(keyword.volume.min)}–${String(keyword.volume.max)} (${keywordSourceLabel(keyword.volume.source)})`;
}

export function dossierMarkdown(dossier: Dossier): string {
  const out: string[] = [
    '# Research Dossier',
    '',
    `สร้างเมื่อ ${dossier.generatedAt} · ${dossier.passed ? 'ผ่านด่านคุณภาพทุกข้อ' : 'ยังไม่ผ่านด่านคุณภาพ'}`,
    '',
    '## ด่านคุณภาพ',
    '',
    ...table(
      ['ด่าน', 'ผล', 'เหตุผล'],
      dossier.checks.map((check) => [
        checkLabel(check.id),
        check.pass ? 'ผ่าน' : 'ไม่ผ่าน',
        check.reason,
      ]),
    ),
    '',
    '## ขอบเขตงานวิจัย',
    '',
  ];
  if (dossier.scope === null) {
    out.push('ยังไม่มีขอบเขตงานวิจัย', '');
  } else {
    out.push(
      ...dossier.scope.goals.map((goal) => `- เป้าหมาย: ${md(goal)}`),
      ...dossier.scope.audiences.map(
        (audience) =>
          `- ${audience.audience.toUpperCase()}: ${md(audience.description)} (${audience.primaryConversion})`,
      ),
      `- เว็บเดิม: ${md(dossier.scope.currentSiteUrl ?? 'ยังไม่มี')}`,
      '',
      ...table(
        ['ช่วง', 'Sessions', 'Key events', 'คลิกจาก Google', 'คำค้นหน้าแรก', 'ลีด Meta'],
        dossier.scope.baseline.windows.map((window) => [
          `${String(window.days)} วัน`,
          String(window.kpis.sessions),
          String(window.kpis.keyEvents),
          String(window.kpis.searchClicks),
          String(window.kpis.queriesInTop10),
          String(window.kpis.metaLeads),
        ]),
      ),
      '',
    );
  }
  out.push(
    '## กลุ่มลูกค้า',
    '',
    ...dossier.personas.map(
      (persona) =>
        `- **${md(persona.name)}** (${persona.audience}, ${persona.status}): ${md(persona.description)}`,
    ),
    '',
    '## ข้อค้นพบ',
    '',
    `หลักฐาน ${String(dossier.evidence.total)} ชิ้น`,
    '',
    ...dossier.findings.map(
      (finding) =>
        `- ${md(finding.statement)} (${finding.strength === 'supported' ? 'มีหลักฐานรองรับ' : 'อ่อน'})`,
    ),
    '',
    '## คีย์เวิร์ด',
    '',
    ...table(
      ['คำค้น', 'Intent', 'กลุ่ม', 'แหล่ง', 'ปริมาณค้นหา', 'อันดับ'],
      dossier.keywords.map((keyword) => [
        keyword.query,
        intentLabel(keyword.intent),
        keyword.cluster,
        keywordSourceLabel(keyword.source),
        volumeText(keyword),
        keyword.ranking === null ? '-' : String(keyword.ranking.position),
      ]),
    ),
    '',
    '## ช่องว่างจากคู่แข่ง',
    '',
    ...table(
      ['หัวข้อ', 'คู่แข่ง', 'แบรนด์ของเรา'],
      dossier.gaps.map((row) => [
        row.topic,
        row.competitors.map((competitor) => competitor.name).join(', '),
        coverageLabel(row.coverage),
      ]),
    ),
    '',
    '## หัวข้อคอนเทนต์',
    '',
    ...table(
      ['หัวข้อ', 'Intent', 'คะแนน', 'สถานะ'],
      dossier.opportunities.map((row) => [
        row.title,
        intentLabel(row.intent),
        String(row.scoring.score),
        row.status === 'excluded'
          ? `ห้ามใช้: ${exclusionLabel(row.exclusionReason ?? '')}${row.alternativeAngle === null ? '' : ` (มุมทดแทน: ${row.alternativeAngle})`}`
          : 'ใช้ได้',
      ]),
    ),
    '',
    '## GEO baseline',
    '',
    `ถูกพูดถึง ${pct(dossier.geo.summary.mentionRate)} · share of voice ${pct(dossier.geo.summary.shareOfVoice)}`,
    '',
    ...dossier.geo.summary.byAssistant.map(
      (row) =>
        `- ${assistantLabel(row.assistant)}: ${String(row.answered)} คำตอบ, ถูกพูดถึง ${pct(row.mentionRate)}`,
    ),
    '',
    '## ความเร็วเว็บเดิม',
    '',
    dossier.performance.run === null
      ? dossier.performance.waiver === null
        ? 'ยังไม่ได้วัด'
        : `ยกเว้น: ${md(dossier.performance.waiver)}`
      : `${dossier.performance.run.measuredOn} · Performance ${String(dossier.performance.run.scores.performance)} · LCP ${dossier.performance.run.lab.lcpMs === null ? '-' : `${String(dossier.performance.run.lab.lcpMs)} ms`}`,
    '',
  );
  return out.join('\n');
}

const HEADER = ['ส่วน', 'รายการ', 'ผล / intent', 'คะแนน / อันดับ', 'รายละเอียด'];

/**
 * One CSV with a "section" column, so it opens as a single sheet: every check, then every
 * opportunity, then every keyword (its detail is the cluster, followed by the "Planner (export)"
 * marking when its volume comes from an approved export).
 */
export function dossierCsv(dossier: Dossier): string {
  const rows: (string | number)[][] = [
    ...dossier.checks.map((check) => [
      'ด่านคุณภาพ',
      checkLabel(check.id),
      check.pass ? 'ผ่าน' : 'ไม่ผ่าน',
      '',
      check.reason,
    ]),
    ...dossier.opportunities.map((row) => [
      'หัวข้อคอนเทนต์',
      row.title,
      intentLabel(row.intent),
      row.scoring.score,
      row.status === 'excluded' ? `ห้ามใช้: ${exclusionLabel(row.exclusionReason ?? '')}` : 'ใช้ได้',
    ]),
    ...dossier.keywords.map((keyword) => [
      'คีย์เวิร์ด',
      keyword.query,
      intentLabel(keyword.intent),
      keyword.ranking === null ? '' : keyword.ranking.position,
      keyword.plannerExport
        ? `${keyword.cluster} · ${plannerExportNote(keyword.plannerExport)}`
        : keyword.cluster,
    ]),
  ];
  return csvDocument(HEADER, rows);
}

/** `research-dossier_<date>.<extension>`; the date keeps numbers and dashes only. */
export function dossierFileName(dossier: Dossier, extension: 'csv' | 'md'): string {
  const date = dossier.generatedAt.slice(0, 10).replaceAll(/[^0-9-]/g, '');
  return `research-dossier_${date}.${extension}`;
}
