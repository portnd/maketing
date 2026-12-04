import type { Id } from '@agency-os/kernel';
import { ENGINE_LABELS, ENGINES, type Engine } from './engines.js';
import type { BusinessModel, ResolvedPlaybook } from './playbooks.js';

/**
 * The Data Requirement Registry (ACTION_PLAN §8.13 step 3, ADR 0031): every piece of data an
 * engine needs from a client, how important it is, how it is obtained and who usually owns
 * getting it. It lives in code, so a change is reviewed and versioned with the engines that
 * depend on it; the database only stores what people recorded about the manual ones.
 */

export type BrandId = Id<'BrandId'>;

export { ENGINE_LABELS, ENGINES, type Engine };

/** `blocker`: the engine cannot run without it. `important`: it runs, but worse. */
export const LEVELS = ['blocker', 'important', 'nice_to_have'] as const;
export type Level = (typeof LEVELS)[number];

export const OWNERS = ['agency', 'client'] as const;
export type Owner = (typeof OWNERS)[number];

/** Brand Brain document kinds the registry counts (a subset of Brand Brain's own list). */
export type DocumentKindFact = 'service_doc' | 'website' | 'faq' | 'testimonial' | 'policy';
/** Analytics providers the registry checks (a subset of the analytics module's list). */
export type ProviderFact = 'search_console' | 'ga4' | 'meta_ads';

/** Where an automatic requirement's status comes from: data the system already holds. */
export type AutoFact =
  | { readonly kind: 'documents'; readonly documentKind: DocumentKindFact }
  | { readonly kind: 'approved_profile' }
  | { readonly kind: 'connection'; readonly provider: ProviderFact }
  /** The brand's research program has an approved Research Dossier (ADR 0047). */
  | { readonly kind: 'research_approved' }
  /** A recorded Google Business Profile listing the agency manages (ADR 0050). */
  | { readonly kind: 'gbp_manager_access' }
  /** A recorded Google Business Profile listing Google has verified (ADR 0050). */
  | { readonly kind: 'gbp_location_verified' };

interface RequirementBase {
  /** `engine.name`; stored as the row key of manual statuses, so never renamed. */
  readonly key: string;
  readonly engine: Engine;
  readonly level: Level;
  /** Thai, shown to the team and the client. */
  readonly label: string;
  /** Thai, short: how the data is obtained. */
  readonly howToObtain: string;
  readonly defaultOwner: Owner;
  /**
   * The business models the requirement applies to (ADR 0049); absent means every model. A brand
   * without a business model is read as `service_booking`.
   */
  readonly appliesTo?: readonly BusinessModel[];
}

/**
 * - `auto`: derived from system data at read time, never stored or set by hand
 * - `manual`: a person records its status, owner and evidence
 */
export type Requirement =
  | (RequirementBase & { readonly source: 'auto'; readonly fact: AutoFact })
  | (RequirementBase & { readonly source: 'manual' });

export type RequirementSource = Requirement['source'];

/** Mirrors the CHECK constraint on onboarding.requirement_statuses.requirement_key. */
export const REQUIREMENT_KEY_FORMAT = /^[a-z][a-z_]{1,30}\.[a-z][a-z0-9_]{1,60}$/;

const documents = (documentKind: DocumentKindFact): AutoFact => ({
  kind: 'documents',
  documentKind,
});
const connection = (provider: ProviderFact): AutoFact => ({ kind: 'connection', provider });

/** Business models whose customers find them on Google Maps (ADR 0049 §6, ADR 0050). */
const LOCAL_SEARCH_MODELS: readonly BusinessModel[] = [
  'service_booking',
  'quote_project',
  'local_retail',
  'lead_gen',
];

export const REQUIREMENTS: readonly Requirement[] = [
  {
    key: 'brand_brain.services_pricing',
    engine: 'brand_brain',
    level: 'blocker',
    label: 'บริการและราคา',
    howToObtain: 'ลูกค้าส่งรายการบริการและราคา หรือนำเข้าจากหน้าบริการบนเว็บไซต์',
    defaultOwner: 'client',
    source: 'auto',
    fact: documents('service_doc'),
  },
  {
    key: 'brand_brain.approved_profile',
    engine: 'brand_brain',
    level: 'blocker',
    label: 'Brand Profile ที่อนุมัติแล้ว',
    howToObtain: 'ให้ AI ร่างใน Claude chat จากเอกสาร แล้วผู้มีสิทธิ์อนุมัติใน Console',
    defaultOwner: 'agency',
    source: 'auto',
    fact: { kind: 'approved_profile' },
  },
  {
    key: 'brand_brain.website_pages',
    engine: 'brand_brain',
    level: 'important',
    label: 'เนื้อหาเว็บไซต์ของแบรนด์',
    howToObtain: 'นำเข้าหน้าเว็บผ่าน Claude chat (prompt onboard_brand)',
    defaultOwner: 'agency',
    source: 'auto',
    fact: documents('website'),
  },
  {
    key: 'brand_brain.faq',
    engine: 'brand_brain',
    level: 'important',
    label: 'คำถามที่พบบ่อย (FAQ)',
    howToObtain: 'ลูกค้าส่งคำถามที่เจอบ่อย หรือรวบรวมจากแชตและเว็บไซต์',
    defaultOwner: 'client',
    source: 'auto',
    fact: documents('faq'),
  },
  {
    key: 'brand_brain.policies',
    engine: 'brand_brain',
    level: 'important',
    label: 'นโยบาย (ยกเลิก เลื่อนนัด คืนเงิน)',
    howToObtain: 'ลูกค้าส่งนโยบายที่ใช้จริง',
    defaultOwner: 'client',
    source: 'auto',
    fact: documents('policy'),
  },
  {
    key: 'brand_brain.testimonials',
    engine: 'brand_brain',
    level: 'nice_to_have',
    label: 'รีวิวจากลูกค้าที่ยินยอมให้ใช้',
    howToObtain: 'ลูกค้าส่งรีวิวที่ผู้รีวิวยินยอมให้แบรนด์ใช้',
    defaultOwner: 'client',
    source: 'auto',
    fact: documents('testimonial'),
  },
  {
    key: 'research.dossier_approved',
    engine: 'research',
    level: 'blocker',
    label: 'งานวิจัยแบรนด์ที่อนุมัติแล้ว (Research Dossier)',
    howToObtain: 'ให้ AI วิจัยตลาดใน Claude chat แล้วผู้มีสิทธิ์อนุมัติ Research Dossier ในแท็บวิจัยแบรนด์',
    defaultOwner: 'agency',
    source: 'auto',
    fact: { kind: 'research_approved' },
  },
  {
    key: 'content.publishing_access',
    engine: 'content',
    level: 'blocker',
    label: 'สิทธิ์โพสต์ในช่องทางโซเชียลหลักของแบรนด์',
    howToObtain: 'ลูกค้าเพิ่มเอเจนซี่เป็นผู้ดูแลหรือผู้แก้ไขในเพจและบัญชีที่ใช้โพสต์',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'pipeline.lead_handler',
    engine: 'pipeline',
    level: 'blocker',
    appliesTo: ['service_booking', 'quote_project', 'b2b_sales', 'lead_gen'],
    label: 'ผู้รับ lead และขั้นตอนติดต่อกลับ (โทร นัดสำรวจ ใบเสนอราคา)',
    howToObtain: 'ลูกค้าระบุคนรับเรื่อง เวลาตอบกลับ และขั้นตอนจนถึงใบเสนอราคา',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'web.domain_access',
    engine: 'web',
    level: 'blocker',
    label: 'สิทธิ์จัดการเว็บไซต์ โดเมน และ DNS',
    howToObtain: 'ลูกค้าให้สิทธิ์ผู้ดูแลเว็บไซต์และ DNS กับเอเจนซี่ (ไม่ต้องให้รหัสผ่าน)',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'reporting.search_console',
    engine: 'reporting',
    level: 'blocker',
    label: 'Google Search Console (เชื่อมและดึงข้อมูลแล้ว)',
    howToObtain: 'ลูกค้าเพิ่ม service account ของเอเจนซี่ใน Search Console แล้วเชื่อมในแท็บข้อมูลการตลาด',
    defaultOwner: 'client',
    source: 'auto',
    fact: connection('search_console'),
  },
  {
    key: 'reporting.ga4',
    engine: 'reporting',
    level: 'blocker',
    label: 'Google Analytics 4 (เชื่อมและดึงข้อมูลแล้ว)',
    howToObtain: 'ลูกค้าเพิ่ม service account เป็น Viewer ใน GA4 แล้วเชื่อมในแท็บข้อมูลการตลาด',
    defaultOwner: 'client',
    source: 'auto',
    fact: connection('ga4'),
  },
  {
    key: 'reporting.meta_ads',
    engine: 'reporting',
    level: 'important',
    label: 'ข้อมูลโฆษณา Meta (เชื่อมและดึงข้อมูลแล้ว)',
    howToObtain: 'ลูกค้าสร้าง System User สิทธิ์ ads_read แล้วเชื่อมในแท็บข้อมูลการตลาด',
    defaultOwner: 'client',
    source: 'auto',
    fact: connection('meta_ads'),
  },
  {
    key: 'media.business_manager_partner',
    engine: 'media',
    level: 'blocker',
    label: 'สิทธิ์ partner ใน Business Manager ของลูกค้า',
    howToObtain: 'ลูกค้าเพิ่มเอเจนซี่เป็น partner ใน Business Settings (ไม่ต้องให้รหัสผ่าน)',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'media.ad_payment_method',
    engine: 'media',
    level: 'blocker',
    label: 'วิธีชำระเงินของบัญชีโฆษณา',
    howToObtain: 'ลูกค้าผูกวิธีชำระเงินในบัญชีโฆษณาด้วยตัวเอง',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'media.approved_budget',
    engine: 'media',
    level: 'blocker',
    label: 'งบโฆษณาที่ลูกค้าอนุมัติ',
    howToObtain: 'ลูกค้ายืนยันงบรายเดือนเป็นลายลักษณ์อักษร',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'media.meta_pixel_capi',
    engine: 'media',
    level: 'blocker',
    label: 'Meta Pixel และ Conversions API ยิงถูกต้อง',
    howToObtain: 'เอเจนซี่ติดตั้งแล้วตรวจใน Events Manager',
    defaultOwner: 'agency',
    source: 'manual',
  },
  {
    key: 'conversation.line_oa_messaging_api',
    engine: 'conversation',
    level: 'blocker',
    label: 'สิทธิ์ LINE OA Messaging API',
    howToObtain: 'ลูกค้าเพิ่มเอเจนซี่เป็นผู้ดูแลใน LINE Official Account Manager และเปิด Messaging API',
    defaultOwner: 'client',
    source: 'manual',
  },
  // Derived from the listings the Local Search engine holds (ADR 0050); statuses people recorded
  // for the manager key before it became automatic are ignored, like every non-manual key.
  {
    key: 'local_search.google_business_profile_manager',
    appliesTo: LOCAL_SEARCH_MODELS,
    engine: 'local_search',
    level: 'blocker',
    label: 'สิทธิ์ manager ของ Google Business Profile',
    howToObtain: 'ลูกค้าเชิญอีเมลของเอเจนซี่เป็น manager ในโปรไฟล์ธุรกิจ แล้วบันทึกโปรไฟล์ในแท็บ Local / รีวิว',
    defaultOwner: 'client',
    source: 'auto',
    fact: { kind: 'gbp_manager_access' },
  },
  {
    key: 'local_search.location_verified',
    appliesTo: LOCAL_SEARCH_MODELS,
    engine: 'local_search',
    level: 'blocker',
    label: 'โปรไฟล์ธุรกิจที่ Google ยืนยันแล้ว',
    howToObtain: 'ยืนยันโปรไฟล์ธุรกิจกับ Google (โปสการ์ด โทรศัพท์ หรือวิดีโอ) แล้วบันทึกสถานะในแท็บ Local / รีวิว',
    defaultOwner: 'client',
    source: 'auto',
    fact: { kind: 'gbp_location_verified' },
  },
  {
    key: 'booking.services',
    appliesTo: ['service_booking'],
    engine: 'booking',
    level: 'blocker',
    label: 'บริการที่เปิดจอง (ระยะเวลาและราคา)',
    howToObtain: 'ลูกค้ายืนยันรายการบริการที่จองได้',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'booking.providers',
    appliesTo: ['service_booking'],
    engine: 'booking',
    level: 'blocker',
    label: 'ผู้ให้บริการ',
    howToObtain: 'ลูกค้าส่งรายชื่อผู้ให้บริการและบริการที่แต่ละคนทำได้',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'booking.availability',
    appliesTo: ['service_booking'],
    engine: 'booking',
    level: 'blocker',
    label: 'วันและเวลาที่ว่าง',
    howToObtain: 'ลูกค้าส่งตารางเวลาทำงานและวันหยุด',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'booking.service_area',
    appliesTo: ['service_booking'],
    engine: 'booking',
    level: 'important',
    label: 'พื้นที่ให้บริการนอกสถานที่',
    howToObtain: 'ลูกค้าระบุเขตหรือจังหวัดที่ไปให้บริการถึงบ้านได้',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'compliance.privacy_notice',
    engine: 'compliance',
    level: 'blocker',
    label: 'ประกาศความเป็นส่วนตัว (privacy notice)',
    howToObtain: 'เอเจนซี่ให้ template ลูกค้าตรวจแล้วเผยแพร่บนเว็บไซต์',
    defaultOwner: 'client',
    source: 'manual',
  },
  {
    key: 'compliance.consent_banner',
    engine: 'compliance',
    level: 'important',
    label: 'Consent banner บนเว็บไซต์',
    howToObtain: 'เอเจนซี่ติดตั้งบนเว็บไซต์ของลูกค้า',
    defaultOwner: 'agency',
    source: 'manual',
  },
  {
    key: 'compliance.prohibited_claims',
    engine: 'compliance',
    level: 'blocker',
    label: 'คำกล่าวอ้างต้องห้ามที่ลูกค้ายืนยันแล้ว',
    howToObtain: 'ทบทวนรายการคำต้องห้ามใน Brand Profile กับลูกค้า',
    defaultOwner: 'client',
    source: 'manual',
  },
];

const BY_KEY: ReadonlyMap<string, Requirement> = new Map(REQUIREMENTS.map((r) => [r.key, r]));

export function findRequirement(key: string): Requirement | undefined {
  return BY_KEY.get(key);
}

/** Keys people may set a status for; automatic requirements are derived, never recorded. */
export const MANUAL_REQUIREMENT_KEYS: readonly string[] = REQUIREMENTS.filter(
  (requirement) => requirement.source === 'manual',
).map((requirement) => requirement.key);

/**
 * The requirements that apply to a brand on this playbook, in registry order (ADR 0049): those of
 * an engine in the playbook's engine order whose `appliesTo` names the model (absent: every
 * model). The legacy playbook (a brand without a business model) has model `service_booking` and
 * every engine.
 */
export function requirementsFor(
  playbook: Pick<ResolvedPlaybook, 'model' | 'engineOrder'>,
  registry: readonly Requirement[] = REQUIREMENTS,
): Requirement[] {
  return registry.filter(
    (requirement) =>
      playbook.engineOrder.includes(requirement.engine) &&
      (requirement.appliesTo === undefined || requirement.appliesTo.includes(playbook.model)),
  );
}
