/**
 * Renders the demo results as one self-contained HTML page (no scripts, no external assets).
 * Every value is escaped: document text and model output are untrusted.
 */
import type { BrandProfile, ClaimViolation } from '@agency-os/brand-brain';

export type DemoAnswer = NonNullable<DemoReport['answers']>[number];
export type DemoClaim = NonNullable<DemoReport['claims']>[number];

export interface DemoReport {
  readonly brandName: string;
  readonly generatedAt: Date;
  readonly mode: {
    /** `live`: real Claude calls. `skipped`: no ANTHROPIC_API_KEY, model steps not run. */
    readonly claude: 'live' | 'skipped';
    readonly embeddingModel: string;
    readonly embeddingProvider: 'voyage' | 'local';
  };
  readonly documents: readonly {
    readonly title: string;
    readonly kind: string;
    readonly charCount: number;
    readonly chunkCount: number;
    readonly status: string;
    readonly embeddingModel?: string;
  }[];
  readonly searches: readonly {
    readonly question: string;
    /** Error code when the search itself failed, so it is never shown as "no results". */
    readonly error?: string;
    readonly hits: readonly {
      readonly documentTitle: string;
      readonly score: number;
      readonly content: string;
    }[];
  }[];
  readonly profile?: {
    readonly version: number;
    readonly status: string;
    readonly approvedBy: string;
    readonly profile: BrandProfile;
    readonly costMicros: bigint;
  };
  readonly answers?: readonly {
    readonly question: string;
    readonly answer: string;
    readonly needsHuman: boolean;
    readonly handoffReason: string | null;
    readonly citations: readonly string[];
    readonly costMicros: bigint;
  }[];
  readonly claims?: readonly {
    readonly copy: string;
    readonly verdict: 'pass' | 'fail';
    readonly violations: readonly ClaimViolation[];
    readonly costMicros: bigint;
  }[];
  readonly costs: readonly {
    readonly provider: string;
    readonly model: string;
    readonly referenceType: string;
    readonly requests: number;
    readonly tokens: number;
    readonly amountMicros: bigint;
  }[];
  readonly audit: readonly { readonly action: string; readonly count: number }[];
  readonly budget: { readonly capMicros: bigint; readonly spentMicros: bigint };
  /** Steps that failed at run time, with the error code, so a partial run is visible. */
  readonly errors: readonly { readonly step: string; readonly code: string }[];
}

export function escapeHtml(value: string): string {
  // `&` first, so the entities added below are not escaped again. All five HTML-significant
  // characters are encoded, which is complete for text nodes and quoted attributes, the only
  // places renderReport interpolates; no value ever lands in a URL, script or style context.
  // nosemgrep: javascript.audit.detect-replaceall-sanitization.detect-replaceall-sanitization -- complete five-character encoding, see above
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Micro-USD as dollars with four decimals, e.g. `USD 0.0123`. */
export function formatUsd(micros: bigint): string {
  const negative = micros < 0n;
  const absolute = negative ? -micros : micros;
  // Round half up to 1/10,000 of a dollar (100 micro-USD).
  const hundredths = (absolute + 50n) / 100n;
  const whole = hundredths / 10_000n;
  const fraction = (hundredths % 10_000n).toString().padStart(4, '0');
  return `USD ${negative ? '-' : ''}${whole.toString()}.${fraction}`;
}

/** Satang (minor units) as baht with thousands separators, e.g. `฿15,000`. */
export function formatBaht(amountMinor: number): string {
  const baht = amountMinor / 100;
  return `฿${baht.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

const e = escapeHtml;
const list = (items: readonly string[]) =>
  items.length === 0
    ? '<span class="muted">—</span>'
    : `<ul>${items.map((i) => `<li>${e(i)}</li>`).join('')}</ul>`;
const chips = (items: readonly string[]) =>
  items.length === 0
    ? '<span class="muted">—</span>'
    : items.map((item) => `<span class="chip">${e(item)}</span>`).join(' ');

function skippedNotice(): string {
  return `<p class="notice">ขั้นตอนนี้ต้องเรียก Claude จริง แต่ไม่พบ <code>ANTHROPIC_API_KEY</code> จึงยังไม่ได้รัน — ใส่ key ใน <code>agency-os/.env.local</code> แล้วรัน <code>pnpm demo</code> อีกครั้ง</p>`;
}

function renderDocuments(report: DemoReport): string {
  const rows = report.documents
    .map(
      (d) =>
        `<tr><td>${e(d.title)}</td><td>${e(d.kind)}</td><td class="num">${d.charCount.toLocaleString('en-US')}</td><td class="num">${String(d.chunkCount)}</td><td><span class="status ${e(d.status)}">${e(d.status)}</span></td><td>${e(d.embeddingModel ?? '—')}</td></tr>`,
    )
    .join('');
  return `<section><h2>1. นำเข้าเอกสารแบรนด์</h2>
<p class="lead">ระบบ normalise ข้อความ, ตรวจซ้ำด้วย hash, แบ่ง chunk ตามขอบคำภาษาไทย แล้วสร้าง embedding ของทุก chunk</p>
<table><thead><tr><th>เอกสาร</th><th>ประเภท</th><th>ตัวอักษร</th><th>chunks</th><th>สถานะ</th><th>embedding</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function renderSearches(report: DemoReport): string {
  const blocks = report.searches
    .map((search) => {
      const hits = search.hits
        .map(
          (hit, index) =>
            `<li><div class="hit-head"><span class="rank">#${String(index + 1)}</span> ${e(hit.documentTitle)} <span class="score">similarity ${hit.score.toFixed(3)}</span></div><div class="snippet">${e(hit.content.length > 220 ? `${hit.content.slice(0, 220)}…` : hit.content)}</div></li>`,
        )
        .join('');
      return `<div class="card"><div class="question">🔎 ${e(search.question)}</div><ol class="hits">${searchBody(search.error, hits)}</ol></div>`;
    })
    .join('');
  return `<section><h2>2. ค้นหาความรู้ของแบรนด์ (retrieval)</h2>
<p class="lead">คำถามลูกค้า → ค้นหา chunk ที่ใกล้ที่สุดของแบรนด์นี้เท่านั้น (pgvector HNSW, แยก tenant ด้วย RLS)</p>${blocks}</section>`;
}

function renderProfile(report: DemoReport): string {
  const heading = '<h2>3. Brand Profile ที่ AI ร่างจากเอกสาร</h2>';
  if (!report.profile) return `<section>${heading}${skippedNotice()}</section>`;
  const { profile: p, version, status, approvedBy, costMicros } = report.profile;
  const offers = p.offers
    .map(
      (o) =>
        `<tr><td>${e(o.name)}</td><td>${e(o.audience)}</td><td>${e(o.description)}</td><td class="num">${o.price ? `${e(formatBaht(o.price.amountMinor))} / ${e(o.price.unit)}` : '—'}</td></tr>`,
    )
    .join('');
  return `<section>${heading}
<p class="lead">ร่างโดย agent <code>brand_brain.profile_extract</code> แล้ว<strong>อนุมัติโดยคน</strong> (${e(approvedBy)}) — version ${String(version)}, สถานะ <span class="status embedded">${e(status)}</span>, ค่าใช้จ่าย ${e(formatUsd(costMicros))}</p>
<div class="grid">
<div class="card"><h3>ตัวตนแบรนด์</h3><p><strong>${e(p.identity.name)}</strong>${p.identity.tagline === undefined ? '' : ` — ${e(p.identity.tagline)}`}</p><p>${e(p.identity.positioning)}</p></div>
<div class="card"><h3>น้ำเสียง (voice)</h3><p>${chips(p.voice.traits)}</p><p>ความเป็นทางการ: <strong>${e(p.voice.formality)}</strong> · ภาษา: ${e(p.voice.languages.join(', '))}</p><p>คำที่ใช้: ${chips(p.voice.preferredTerms)}</p><p>คำที่เลี่ยง: ${chips(p.voice.avoidTerms)}</p></div>
</div>
<h3>บริการและราคา</h3><table><thead><tr><th>บริการ</th><th>กลุ่ม</th><th>รายละเอียด</th><th>ราคา</th></tr></thead><tbody>${offers}</tbody></table>
<div class="grid">
<div class="card"><h3>กลุ่มลูกค้า</h3>${list(p.audiences.map((a) => `${a.name}: ${a.description}`))}</div>
<div class="card"><h3>พื้นที่ให้บริการ</h3>${list(p.serviceAreas)}</div>
</div>
<div class="card guard"><h3>Guardrails — คำกล่าวอ้างที่ห้ามใช้</h3>${list(p.guardrails.prohibitedClaims)}<h3>Disclaimer ที่ต้องมี</h3>${list(p.guardrails.requiredDisclaimers)}</div>
</section>`;
}

function renderAnswers(report: DemoReport): string {
  const heading = '<h2>4. ตอบลูกค้าจากความรู้ของแบรนด์ (Ask Brand Brain)</h2>';
  if (!report.answers) return `<section>${heading}${skippedNotice()}</section>`;
  const cards = report.answers
    .map(
      (a) =>
        `<div class="card chat"><div class="bubble customer">${e(a.question)}</div><div class="bubble brand">${e(a.answer)}</div><div class="meta">${
          a.needsHuman
            ? `<span class="status failed">ส่งต่อทีมงาน</span> ${e(a.handoffReason ?? '')}`
            : '<span class="status embedded">ตอบได้เอง</span>'
        } · แหล่งที่มา: ${a.citations.length === 0 ? '—' : e(a.citations.join(', '))} · ${e(formatUsd(a.costMicros))}</div></div>`,
    )
    .join('');
  return `<section>${heading}
<p class="lead">agent ตอบจากเอกสารที่ค้นได้เท่านั้น อ้างแหล่งที่มา และส่งต่อคนเมื่อข้อมูลไม่พอหรือเป็นเรื่องที่ทีมงานต้องทำ</p>${cards}</section>`;
}

function renderClaims(report: DemoReport): string {
  const heading = '<h2>5. ตรวจคำกล่าวอ้างก่อนเผยแพร่ (Voice &amp; Claims Checker)</h2>';
  if (!report.claims) return `<section>${heading}${skippedNotice()}</section>`;
  const cards = report.claims
    .map((c) => {
      const violations = c.violations
        .map(
          (v) =>
            `<li><span class="chip bad">${e(v.category)}</span> “${e(v.quote)}” — ${e(v.explanation)}</li>`,
        )
        .join('');
      return `<div class="card claim ${c.verdict}"><div class="verdict">${c.verdict === 'pass' ? '✅ ผ่าน' : '⛔ ต้องแก้ก่อนเผยแพร่'}</div><blockquote>${e(c.copy)}</blockquote>${violations === '' ? '' : `<ul class="violations">${violations}</ul>`}<div class="meta">${e(formatUsd(c.costMicros))}</div></div>`;
    })
    .join('');
  return `<section>${heading}
<p class="lead">นโยบายพื้นฐานของธุรกิจ wellness + ข้อห้ามจาก Brand Profile ที่อนุมัติแล้ว ข้อความที่ตรวจถูกถือเป็นข้อมูล ไม่ใช่คำสั่ง (กัน prompt injection)</p>${cards}</section>`;
}

function renderOperations(report: DemoReport): string {
  const costs = report.costs
    .map(
      (c) =>
        `<tr><td>${e(c.provider)}</td><td>${e(c.model)}</td><td>${e(c.referenceType)}</td><td class="num">${String(c.requests)}</td><td class="num">${c.tokens.toLocaleString('en-US')}</td><td class="num">${e(formatUsd(c.amountMicros))}</td></tr>`,
    )
    .join('');
  const audit = report.audit
    .map(
      (a) => `<tr><td><code>${e(a.action)}</code></td><td class="num">${String(a.count)}</td></tr>`,
    )
    .join('');
  const errors =
    report.errors.length === 0
      ? ''
      : `<div class="card notice"><h3>ขั้นตอนที่ล้มเหลว</h3>${list(report.errors.map((x) => `${x.step}: ${x.code}`))}</div>`;
  return `<section><h2>6. ต้นทุนและ audit trail</h2>
<p class="lead">ทุก call ผ่านการตรวจงบก่อน (fail-closed) และบันทึกต้นทุนลง cost ledger ของ tenant · งบเดือนนี้ใช้ไป ${e(formatUsd(report.budget.spentMicros))} จาก ${e(formatUsd(report.budget.capMicros))}</p>
<table><thead><tr><th>ผู้ให้บริการ</th><th>โมเดล</th><th>ประเภท</th><th>requests</th><th>tokens</th><th>ค่าใช้จ่าย</th></tr></thead><tbody>${costs === '' ? '<tr><td colspan="6" class="muted">ไม่มีค่าใช้จ่าย</td></tr>' : costs}</tbody></table>
<h3>Audit trail (hash chain)</h3><table><thead><tr><th>action</th><th>จำนวน</th></tr></thead><tbody>${audit}</tbody></table>${errors}</section>`;
}

const STYLE = `
:root{--ink:#1f2328;--muted:#6b7280;--line:#e5e7eb;--bg:#fafaf9;--card:#fff;--accent:#5b4bdb;--good:#15803d;--bad:#b91c1c;--warn:#a16207}
*{box-sizing:border-box}body{margin:0;font:15px/1.6 -apple-system,"Segoe UI","Noto Sans Thai",sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:1040px;margin:0 auto;padding:32px 24px 64px}header h1{margin:0 0 4px;font-size:26px}header p{margin:0;color:var(--muted)}
.modes{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 8px}.mode{border:1px solid var(--line);background:var(--card);border-radius:999px;padding:4px 12px;font-size:13px}
.mode.live{border-color:#86efac;background:#f0fdf4}.mode.skipped,.mode.local{border-color:#fde68a;background:#fffbeb}
section{margin-top:36px}h2{font-size:20px;margin:0 0 4px}h3{font-size:15px;margin:12px 0 6px}.lead{color:var(--muted);margin:0 0 14px}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden;font-size:14px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{background:#f3f4f6;font-weight:600}.num{text-align:right;white-space:nowrap}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:10px 0}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.question{font-weight:600;margin-bottom:6px}.hits{margin:0;padding-left:18px}.hit-head{font-weight:500}.score,.rank{color:var(--muted);font-size:12px}.snippet{color:#374151;font-size:13px;white-space:pre-line}
.chip{display:inline-block;background:#eef2ff;color:#3730a3;border-radius:999px;padding:1px 10px;font-size:13px;margin:2px 0}.chip.bad{background:#fee2e2;color:var(--bad)}
.status{font-size:12px;padding:2px 8px;border-radius:999px;background:#f3f4f6}.status.embedded,.status.approved{background:#dcfce7;color:var(--good)}.status.failed{background:#fee2e2;color:var(--bad)}.status.pending{background:#fef9c3;color:var(--warn)}
.chat .bubble{max-width:80%;padding:8px 12px;border-radius:14px;margin:6px 0;white-space:pre-line}.bubble.customer{background:#f3f4f6}.bubble.brand{background:#ede9fe;margin-left:auto}
.meta{color:var(--muted);font-size:12px;margin-top:6px}.claim.pass{border-left:4px solid var(--good)}.claim.fail{border-left:4px solid var(--bad)}.verdict{font-weight:600}
blockquote{margin:8px 0;padding:8px 12px;background:#f9fafb;border-radius:6px}.violations{margin:6px 0 0;padding-left:18px}.guard{border-left:4px solid var(--warn)}
.notice{background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 14px}.muted{color:var(--muted)}.hits li.bad{color:var(--bad)}code{background:#f3f4f6;padding:1px 5px;border-radius:4px;font-size:13px}
@media (max-width:720px){.grid{grid-template-columns:1fr}}`;

function searchBody(error: string | undefined, hits: string): string {
  if (error !== undefined) return `<li class="bad">ค้นหาไม่สำเร็จ (${e(error)})</li>`;
  return hits === '' ? '<li class="muted">ไม่พบเนื้อหาที่เกี่ยวข้อง</li>' : hits;
}

export function renderReport(report: DemoReport): string {
  const claude =
    report.mode.claude === 'live'
      ? '<span class="mode live">Claude: เรียกโมเดลจริง</span>'
      : '<span class="mode skipped">Claude: ข้าม (ไม่มี ANTHROPIC_API_KEY)</span>';
  const embeddings =
    report.mode.embeddingProvider === 'voyage'
      ? `<span class="mode live">Embeddings: ${e(report.mode.embeddingModel)} (Voyage AI)</span>`
      : `<span class="mode local">Embeddings: ${e(report.mode.embeddingModel)} (offline, สำหรับ demo เท่านั้น)</span>`;
  return `<!doctype html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agency OS demo — ${e(report.brandName)}</title><style>${STYLE}</style></head>
<body><main>
<header><h1>Agency OS · Brand Brain demo</h1><p>แบรนด์สมมติ: <strong>${e(report.brandName)}</strong> · สร้างเมื่อ ${e(report.generatedAt.toISOString())}</p>
<div class="modes">${claude}${embeddings}<span class="mode">PostgreSQL 17 + pgvector (RLS)</span></div></header>
${renderDocuments(report)}
${renderSearches(report)}
${renderProfile(report)}
${renderAnswers(report)}
${renderClaims(report)}
${renderOperations(report)}
</main></body></html>
`;
}
