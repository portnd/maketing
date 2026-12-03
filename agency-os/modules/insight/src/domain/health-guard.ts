import { checkGuardrails } from '@agency-os/content/contract';
import { conflict } from './common.js';
import type { AppError } from '@agency-os/kernel';

/**
 * The health-condition guard (ADR 0035 §5, founder rule 2026-12-02): personas and findings never
 * segment people by a medical condition or health state. That is sensitive data under PDPA and
 * against Meta's advertising policy. Stress and rest framing is used instead (ACTION_PLAN §3.3).
 *
 * It reuses Content's deterministic guardrail matcher, so the text is normalised the same way:
 * invisible characters, Thai spacing and vowel look-alikes are folded. Thai terms match anywhere
 * (Thai has no word breaks); Latin terms match whole words plus a plural or past suffix.
 *
 * Limits: it is a word list, not understanding. A paraphrase that names no listed term passes, and
 * a person confirming each persona is the real control. False positives ("be patient") are
 * accepted: the refusal names the term so the author can rephrase.
 */
export const HEALTH_CONDITION_TERMS = [
  // Generic markers: disease, illness, patient, diagnosis.
  'โรค',
  'ป่วย',
  'วินิจฉัย',
  'จิตเวช',
  'disease',
  'disorder',
  'syndrome',
  'illness',
  'patient',
  'sufferer',
  'diagnosed',
  'diagnosis',
  'mental illness',
  // Named conditions (Thai).
  'นอนไม่หลับ',
  'ซึมเศร้า',
  'แพนิค',
  'ไบโพลาร์',
  'สมาธิสั้น',
  'ออทิสติก',
  'ออทิซึม',
  'สมองเสื่อม',
  'อัลไซเมอร์',
  'พาร์กินสัน',
  'มะเร็ง',
  'เนื้องอก',
  'เคมีบำบัด',
  'เบาหวาน',
  'ความดันสูง',
  'ความดันโลหิตสูง',
  'หลอดเลือดสมอง',
  'อัมพาต',
  'ไมเกรน',
  'ข้ออักเสบ',
  'ปวดเรื้อรัง',
  'ออฟฟิศซินโดรม',
  'หอบหืด',
  'ลมชัก',
  'หูอื้อ',
  'เอชไอวี',
  // Named conditions (English).
  'insomnia',
  'sleep apnea',
  'depression',
  'anxiety disorder',
  'panic attack',
  'ptsd',
  'bipolar',
  'schizophrenia',
  'adhd',
  'autism',
  'autistic',
  'dementia',
  'alzheimer',
  'parkinson',
  'cancer',
  'tumor',
  'tumour',
  'chemotherapy',
  'diabetes',
  'diabetic',
  'hypertension',
  'high blood pressure',
  'stroke',
  'migraine',
  'arthritis',
  'fibromyalgia',
  'chronic pain',
  'office syndrome',
  'asthma',
  'epilepsy',
  'tinnitus',
  'obesity',
  'hiv',
  // Health states: pregnancy, fertility, menopause.
  'ตั้งครรภ์',
  'ตั้งท้อง',
  'หลังคลอด',
  'มีบุตรยาก',
  'วัยทอง',
  'pregnant',
  'pregnancy',
  'postpartum',
  'infertility',
  'menopause',
] as const;

/** What the refusal suggests instead (in the user's language, Thai first). */
export const HEALTH_REFRAME_HINT =
  'ใช้มุมความเครียด การพักผ่อน หรือไลฟ์สไตล์แทนชื่อโรคหรือภาวะสุขภาพ ' +
  '(use stress, rest or lifestyle framing instead of a condition)';

export interface HealthMatch {
  /** The listed terms found, each once, in list order. */
  readonly terms: readonly string[];
  /** The fields they were found in, each once, in the order given. */
  readonly fields: readonly string[];
}

// The matcher records when it ran; the guard only needs its findings.
const NEVER = new Date(0);

/** The listed health terms in each of `fields` (name → text); empty when there are none. */
export function findHealthTerms(fields: Readonly<Record<string, string>>): HealthMatch {
  const terms = new Set<string>();
  const hit: string[] = [];
  for (const [field, text] of Object.entries(fields)) {
    const check = checkGuardrails(
      { title: '', body: text, hashtags: [], mediaNotes: null },
      {
        profileVersion: 0,
        prohibitedClaims: HEALTH_CONDITION_TERMS,
        avoidTerms: [],
        requiredDisclaimers: [],
      },
      NEVER,
    );
    if (check.findings.length === 0) continue;
    hit.push(field);
    for (const finding of check.findings) terms.add(finding.term);
  }
  return {
    terms: HEALTH_CONDITION_TERMS.filter((term) => terms.has(term)),
    fields: hit,
  };
}

/**
 * Refuses text that segments by health condition: `CONFLICT` with reason
 * `health_condition_segmentation`, the terms and fields found, and a reframing hint.
 */
export function checkHealthSegmentation(
  fields: Readonly<Record<string, string>>,
): AppError | undefined {
  const match = findHealthTerms(fields);
  if (match.terms.length === 0) return undefined;
  return conflict('Personas and findings never segment people by a health condition', {
    reason: 'health_condition_segmentation',
    terms: [...match.terms],
    fields: [...match.fields],
    hint: HEALTH_REFRAME_HINT,
  });
}
