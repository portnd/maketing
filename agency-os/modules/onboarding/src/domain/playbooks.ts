import type { Engine } from './engines.js';
import { ENGINES } from './engines.js';

/**
 * Business-model playbooks (ADR 0049): how a brand makes money decides what its leads are, which
 * engines come first, which data it needs and which claims it must never make. Engines read the
 * brand's playbook instead of assuming one vertical. Pure data and functions, versioned in code
 * like the Data Requirement Registry, so a change is reviewed with the engines that read it.
 */

/** How the brand sells. Mirrors the CHECK on brand_brain.brands.business_model. */
export const BUSINESS_MODELS = [
  'service_booking',
  'quote_project',
  'b2b_sales',
  'ecommerce',
  'local_retail',
  'lead_gen',
] as const;
export type BusinessModel = (typeof BUSINESS_MODELS)[number];

/**
 * Regulated claim families the brand's copy can touch. Mirrors the CHECK on
 * brand_brain.brands.claim_packs; an empty list means none applies.
 * - `health_wellness`: no medical claims, no segmenting people by a health condition
 * - `financial_return`: savings, payback and returns only as estimates, never guaranteed
 * - `regulated_finance`: investment-style returns and risk, never guaranteed or risk-free
 */
export const CLAIM_PACKS = ['health_wellness', 'financial_return', 'regulated_finance'] as const;
export type ClaimPack = (typeof CLAIM_PACKS)[number];

/** Who a brand sells to (D14). */
export const AUDIENCES = ['b2c', 'b2b'] as const;
export type Audience = (typeof AUDIENCES)[number];

/**
 * The closed set of conversions a lead goal, a content goal or a landing page can name.
 * `awareness` is a content goal only (reach, no lead).
 */
export const CONVERSIONS = [
  'line_add',
  'booking_request',
  'quote_request',
  'b2b_quote',
  'phone_call',
  'form_lead',
  'purchase',
  'awareness',
] as const;
export type Conversion = (typeof CONVERSIONS)[number];

/** Conversions that are a lead: everything but `awareness`. */
export const LEAD_CONVERSIONS = [
  'line_add',
  'booking_request',
  'quote_request',
  'b2b_quote',
  'phone_call',
  'form_lead',
  'purchase',
] as const satisfies readonly Exclude<Conversion, 'awareness'>[];
export type LeadConversion = (typeof LEAD_CONVERSIONS)[number];

/**
 * Which lead conversions an audience can ever convert by, across every playbook. Mirrors the CHECK
 * on insight.personas (personas_goal_fits_audience): a company never books a home session or
 * buys from the shop as a consumer, and a consumer never asks for a B2B quote.
 */
export const CONVERSIONS_BY_AUDIENCE: Readonly<Record<Audience, readonly LeadConversion[]>> = {
  b2c: ['line_add', 'booking_request', 'quote_request', 'phone_call', 'form_lead', 'purchase'],
  b2b: ['b2b_quote', 'line_add', 'phone_call', 'form_lead'],
};

/** Thai names of the conversions, for people. */
export const CONVERSION_LABELS: Readonly<Record<Conversion, string>> = {
  line_add: 'เพิ่มเพื่อน LINE',
  booking_request: 'ขอจอง',
  quote_request: 'ขอใบเสนอราคา',
  b2b_quote: 'ขอใบเสนอราคา (องค์กร)',
  phone_call: 'โทรติดต่อ',
  form_lead: 'กรอกฟอร์มให้ติดต่อกลับ',
  purchase: 'สั่งซื้อ',
  awareness: 'สร้างการรับรู้',
};

/** Thai names of the business models and claim packs, for people. */
export const BUSINESS_MODEL_LABELS: Readonly<Record<BusinessModel, string>> = {
  service_booking: 'บริการแบบจองคิว',
  quote_project: 'งานโปรเจกต์ที่ต้องสำรวจและเสนอราคา',
  b2b_sales: 'ขายให้องค์กร (B2B)',
  ecommerce: 'ขายสินค้าออนไลน์',
  local_retail: 'ร้านค้าในพื้นที่',
  lead_gen: 'หา lead ให้ทีมขาย',
};

export const CLAIM_PACK_LABELS: Readonly<Record<ClaimPack, string>> = {
  health_wellness: 'สุขภาพและเวลเนส',
  financial_return: 'ความคุ้มค่าและผลตอบแทนทางการเงิน',
  regulated_finance: 'การเงินที่มีกฎหมายกำกับ',
};

/**
 * Claims a pack never allows, in Thai and English. They seed a new brand's
 * guardrails.prohibitedClaims and are what deterministic checks look for; the brand's own
 * approved profile can only add to them.
 */
export const CLAIM_PACK_SEEDS: Readonly<Record<ClaimPack, readonly string[]>> = {
  health_wellness: [
    'รักษาโรค',
    'หายขาด',
    'ทดแทนการรักษาของแพทย์',
    'รับประกันผลลัพธ์',
    'cures',
    'treats illness',
    'replaces medical treatment',
    'guaranteed results',
  ],
  financial_return: [
    'คืนทุนแน่นอน',
    'ค่าไฟเป็นศูนย์',
    'การันตีผลตอบแทน',
    'รับประกันการรับซื้อไฟ',
    'guaranteed payback',
    'zero electricity bill',
    'guaranteed return',
    'guaranteed buyback',
  ],
  regulated_finance: [
    'ผลตอบแทนแน่นอน',
    'ไม่มีความเสี่ยง',
    'การันตีกำไร',
    'guaranteed returns',
    'risk-free',
    'guaranteed profit',
  ],
};

/**
 * What finished piece of work makes a brand ask a customer for a Google review (ADR 0050): a
 * completed booking, or a won deal for brands that quote. Only these system events exist; there
 * is no job-completion event yet, so installers are asked about once their deal is won.
 */
export const REVIEW_REQUEST_TRIGGERS = ['booking_completed', 'deal_won'] as const;
export type ReviewRequestTrigger = (typeof REVIEW_REQUEST_TRIGGERS)[number];

export interface Playbook {
  readonly model: BusinessModel;
  /**
   * The lead conversions each audience may convert by, most typical first. Empty: the model does
   * not serve that audience. Always a subset of {@link CONVERSIONS_BY_AUDIENCE}.
   */
  readonly conversionsByAudience: Readonly<Record<Audience, readonly LeadConversion[]>>;
  /** The conversion an audience gets when nobody picks one; undefined for an unserved audience. */
  readonly defaultConversion: Readonly<Record<Audience, LeadConversion | undefined>>;
  /** The engines in the order onboarding should bring them up (readiness shows this order). */
  readonly engineOrder: readonly Engine[];
  /** Claim packs proposed when the model is set; a person confirms them. */
  readonly suggestedClaimPacks: readonly ClaimPack[];
  /** Call-to-action wording in Thai per conversion the model uses (prompts quote it). */
  readonly ctaWording: Readonly<Partial<Record<LeadConversion, string>>>;
  /** Where content for each audience usually goes, in English (prompts quote it). */
  readonly channelMix: Readonly<Record<Audience, string>>;
  /** Claims the model never allows whatever the pack, seeding a new brand's guardrails. */
  readonly prohibitedClaimSeeds: readonly string[];
  /**
   * The events that open a review request draft (ADR 0050); empty: requests are made by hand
   * only. Every request is still approved and sent by a person.
   */
  readonly reviewRequestTriggers: readonly ReviewRequestTrigger[];
}

const NO_CHANNELS = 'not served by this business model';

export const PLAYBOOKS: Readonly<Record<BusinessModel, Playbook>> = {
  service_booking: {
    model: 'service_booking',
    conversionsByAudience: {
      b2c: ['booking_request', 'line_add', 'phone_call', 'form_lead'],
      b2b: ['b2b_quote', 'form_lead', 'phone_call'],
    },
    defaultConversion: { b2c: 'booking_request', b2b: 'b2b_quote' },
    engineOrder: [
      'brand_brain',
      'compliance',
      'research',
      'booking',
      'content',
      'conversation',
      'local_search',
      'pipeline',
      'web',
      'reporting',
      'media',
    ],
    suggestedClaimPacks: [],
    ctaWording: {
      booking_request: 'เลือกวันเวลาแล้วส่งคำขอจองได้ที่ลิงก์',
      line_add: 'แอดไลน์เพื่อสอบถามคิวว่าง',
      phone_call: 'โทรสอบถามคิวได้เลย',
      form_lead: 'ฝากข้อมูลไว้ แล้วเราจะติดต่อกลับ',
      b2b_quote: 'ขอใบเสนอราคาสำหรับองค์กร',
    },
    channelMix: {
      b2c: 'Instagram, TikTok, Facebook, LINE and Google Business Profile',
      b2b: 'LinkedIn and the website',
    },
    prohibitedClaimSeeds: [],
    reviewRequestTriggers: ['booking_completed'],
  },
  quote_project: {
    model: 'quote_project',
    conversionsByAudience: {
      b2c: ['quote_request', 'line_add', 'phone_call', 'form_lead'],
      b2b: ['b2b_quote', 'phone_call', 'line_add', 'form_lead'],
    },
    defaultConversion: { b2c: 'quote_request', b2b: 'b2b_quote' },
    engineOrder: [
      'brand_brain',
      'compliance',
      'research',
      'content',
      'conversation',
      'pipeline',
      'local_search',
      'web',
      'reporting',
      'media',
    ],
    suggestedClaimPacks: [],
    ctaWording: {
      quote_request: 'นัดสำรวจหน้างานฟรี แล้วรับใบเสนอราคา',
      line_add: 'แอดไลน์ส่งรูปหน้างานเพื่อประเมินเบื้องต้น',
      phone_call: 'โทรปรึกษาและนัดสำรวจหน้างาน',
      form_lead: 'กรอกข้อมูลให้ทีมงานติดต่อกลับเพื่อนัดสำรวจ',
      b2b_quote: 'ขอใบเสนอราคาสำหรับโรงงานหรืออาคารพาณิชย์',
    },
    channelMix: {
      b2c: 'Facebook, LINE, Google Business Profile, TikTok and the website',
      b2b: 'the website, LinkedIn, Facebook and LINE',
    },
    prohibitedClaimSeeds: ['ราคานี้ไม่มีค่าใช้จ่ายเพิ่มแน่นอน', 'no extra costs guaranteed'],
    reviewRequestTriggers: ['deal_won'],
  },
  b2b_sales: {
    model: 'b2b_sales',
    conversionsByAudience: {
      b2c: [],
      b2b: ['b2b_quote', 'form_lead', 'phone_call', 'line_add'],
    },
    defaultConversion: { b2c: undefined, b2b: 'b2b_quote' },
    engineOrder: [
      'brand_brain',
      'compliance',
      'research',
      'pipeline',
      'content',
      'web',
      'reporting',
      'media',
    ],
    suggestedClaimPacks: [],
    ctaWording: {
      b2b_quote: 'ขอใบเสนอราคาสำหรับองค์กรของคุณ',
      form_lead: 'ฝากข้อมูลให้ฝ่ายขายติดต่อกลับ',
      phone_call: 'โทรคุยกับฝ่ายขาย',
      line_add: 'แอดไลน์เพื่อคุยกับฝ่ายขาย',
    },
    channelMix: { b2c: NO_CHANNELS, b2b: 'LinkedIn, the website and email' },
    prohibitedClaimSeeds: [],
    reviewRequestTriggers: ['deal_won'],
  },
  ecommerce: {
    model: 'ecommerce',
    conversionsByAudience: {
      b2c: ['purchase', 'line_add', 'form_lead'],
      b2b: ['b2b_quote', 'form_lead'],
    },
    defaultConversion: { b2c: 'purchase', b2b: 'b2b_quote' },
    engineOrder: [
      'brand_brain',
      'compliance',
      'research',
      'web',
      'content',
      'reporting',
      'media',
      'conversation',
    ],
    suggestedClaimPacks: [],
    ctaWording: {
      purchase: 'สั่งซื้อได้ที่ลิงก์',
      line_add: 'แอดไลน์รับโค้ดและข่าวสินค้าใหม่',
      form_lead: 'ลงชื่อรับแจ้งเตือนเมื่อสินค้าเข้า',
      b2b_quote: 'ขอราคาส่งสำหรับร้านค้าและองค์กร',
    },
    channelMix: {
      b2c: 'Instagram, TikTok, Facebook, LINE and the online shop',
      b2b: 'the website and LINE',
    },
    prohibitedClaimSeeds: [],
    reviewRequestTriggers: [],
  },
  local_retail: {
    model: 'local_retail',
    conversionsByAudience: {
      b2c: ['line_add', 'phone_call', 'purchase', 'form_lead'],
      b2b: ['b2b_quote', 'phone_call'],
    },
    defaultConversion: { b2c: 'line_add', b2b: 'b2b_quote' },
    engineOrder: [
      'brand_brain',
      'compliance',
      'research',
      'local_search',
      'content',
      'conversation',
      'reporting',
      'media',
      'web',
    ],
    suggestedClaimPacks: [],
    ctaWording: {
      line_add: 'แอดไลน์ดูโปรและเส้นทางมาร้าน',
      phone_call: 'โทรสอบถามก่อนแวะมาที่ร้าน',
      purchase: 'สั่งซื้อหรือแวะรับที่ร้าน',
      form_lead: 'ฝากข้อมูลให้ร้านติดต่อกลับ',
      b2b_quote: 'ขอใบเสนอราคาสั่งจำนวนมาก',
    },
    channelMix: {
      b2c: 'Google Business Profile, Facebook, LINE, Instagram and TikTok',
      b2b: 'LINE and Facebook',
    },
    prohibitedClaimSeeds: [],
    reviewRequestTriggers: [],
  },
  lead_gen: {
    model: 'lead_gen',
    conversionsByAudience: {
      b2c: ['form_lead', 'line_add', 'phone_call'],
      b2b: ['form_lead', 'b2b_quote', 'phone_call'],
    },
    defaultConversion: { b2c: 'form_lead', b2b: 'form_lead' },
    engineOrder: [
      'brand_brain',
      'compliance',
      'research',
      'web',
      'content',
      'media',
      'reporting',
      'conversation',
      'pipeline',
    ],
    suggestedClaimPacks: [],
    ctaWording: {
      form_lead: 'กรอกฟอร์มให้ผู้เชี่ยวชาญติดต่อกลับ',
      line_add: 'แอดไลน์เพื่อรับคำปรึกษา',
      phone_call: 'โทรปรึกษาฟรี',
      b2b_quote: 'ขอใบเสนอราคาสำหรับองค์กร',
    },
    channelMix: {
      b2c: 'Facebook, TikTok, LINE and the landing page',
      b2b: 'LinkedIn, the website and the landing page',
    },
    prohibitedClaimSeeds: [],
    reviewRequestTriggers: [],
  },
};

/** What Brand Brain stores about how a brand sells (ADR 0049). */
export interface BrandModelFacts {
  /** Null for a brand created before playbooks, until someone sets it. */
  readonly businessModel: BusinessModel | null;
  readonly claimPacks: readonly ClaimPack[];
}

/** The playbook a brand runs on, with the claim packs that apply to it. */
export interface ResolvedPlaybook extends Playbook {
  /**
   * True for a brand without a business model: it keeps the behaviour from before playbooks
   * (client #1's wellness booking business), so nothing that worked before changes.
   */
  readonly legacy: boolean;
  readonly claimPacks: readonly ClaimPack[];
  /** Every lead conversion of any audience, then `awareness`: what a content item may aim at. */
  readonly contentGoals: readonly Conversion[];
}

/**
 * The playbook of a brand created before business models existed: the conversions, engine order
 * and health guard engines used before ADR 0049 (B2C adds the LINE OA or requests a booking, B2B
 * requests a quote; every engine in registry order; health_wellness always on).
 */
export const LEGACY_PLAYBOOK: Playbook = {
  ...PLAYBOOKS.service_booking,
  conversionsByAudience: { b2c: ['line_add', 'booking_request'], b2b: ['b2b_quote'] },
  defaultConversion: { b2c: 'booking_request', b2b: 'b2b_quote' },
  engineOrder: ENGINES,
  suggestedClaimPacks: ['health_wellness'],
};

function contentGoalsOf(playbook: Playbook): Conversion[] {
  const goals: Conversion[] = [];
  for (const audience of AUDIENCES) {
    for (const goal of playbook.conversionsByAudience[audience]) {
      if (!goals.includes(goal)) goals.push(goal);
    }
  }
  return [...goals, 'awareness'];
}

/** Claim packs in their catalogue order, each once. */
function orderedPacks(packs: readonly ClaimPack[]): ClaimPack[] {
  return CLAIM_PACKS.filter((pack) => packs.includes(pack));
}

/**
 * The playbook a brand runs on. A brand without a business model gets {@link LEGACY_PLAYBOOK}
 * with `health_wellness` added to whatever packs it has.
 */
export function resolvePlaybook(facts: BrandModelFacts): ResolvedPlaybook {
  if (facts.businessModel === null) {
    return {
      ...LEGACY_PLAYBOOK,
      legacy: true,
      claimPacks: orderedPacks([...facts.claimPacks, 'health_wellness']),
      contentGoals: contentGoalsOf(LEGACY_PLAYBOOK),
    };
  }
  const playbook = PLAYBOOKS[facts.businessModel];
  return {
    ...playbook,
    legacy: false,
    claimPacks: orderedPacks(facts.claimPacks),
    contentGoals: contentGoalsOf(playbook),
  };
}

/** True when the brand's copy and segments fall under the health and wellness rules. */
export function appliesHealthGuard(playbook: Pick<ResolvedPlaybook, 'claimPacks'>): boolean {
  return playbook.claimPacks.includes('health_wellness');
}

/** The lead conversions an audience may convert by under the playbook (empty when unserved). */
export function conversionsFor(
  playbook: Pick<Playbook, 'conversionsByAudience'>,
  audience: Audience,
): readonly LeadConversion[] {
  return playbook.conversionsByAudience[audience];
}

/** True when `conversion` is a lead conversion the playbook allows for `audience`. */
export function conversionFits(
  playbook: Pick<Playbook, 'conversionsByAudience'>,
  audience: Audience,
  conversion: string,
): boolean {
  return (playbook.conversionsByAudience[audience] as readonly string[]).includes(conversion);
}

/**
 * Claims a brand on this playbook must never make: the model's own seeds, then each pack's, each
 * once. A brand's approved guardrails.prohibitedClaims can only add to these.
 */
export function prohibitedClaimSeeds(
  playbook: Pick<ResolvedPlaybook, 'prohibitedClaimSeeds' | 'claimPacks'>,
): string[] {
  const seeds = [
    ...playbook.prohibitedClaimSeeds,
    ...playbook.claimPacks.flatMap((pack) => CLAIM_PACK_SEEDS[pack]),
  ];
  return [...new Set(seeds)];
}

/** Reads an untrusted value as a business model; undefined when it is none. */
export function parseBusinessModel(value: string): BusinessModel | undefined {
  return (BUSINESS_MODELS as readonly string[]).includes(value)
    ? (value as BusinessModel)
    : undefined;
}

/**
 * The playbooks as text an AI client can follow (MCP prompts): per model, the conversions per
 * audience with their CTA wording and the channel mix. Deterministic, so prompt tests pin it.
 */
export function playbookGuide(
  playbooks: Readonly<Record<BusinessModel, Playbook>> = PLAYBOOKS,
): string {
  const lines = [
    "Business-model playbooks (ADR 0049). get_brand_profile and list_brands return the brand's businessModel and claimPacks; follow the playbook of that model. A brand with businessModel null keeps the original playbook: B2C converts by line_add or booking_request, B2B by b2b_quote, with the health_wellness rules on.",
  ];
  for (const model of BUSINESS_MODELS) {
    const playbook = playbooks[model];
    lines.push(`- ${model}:`);
    for (const audience of AUDIENCES) {
      const conversions = playbook.conversionsByAudience[audience];
      if (conversions.length === 0) {
        lines.push(`  - ${audience}: ${NO_CHANNELS}`);
        continue;
      }
      const ctas = conversions
        .map(
          (conversion) =>
            `${conversion} ("${playbook.ctaWording[conversion] ?? CONVERSION_LABELS[conversion]}")`,
        )
        .join(', ');
      lines.push(
        `  - ${audience}: converts by ${ctas}; channels: ${playbook.channelMix[audience]}`,
      );
    }
  }
  lines.push(
    'Claim packs: health_wellness = no cure, treatment or effect on a named medical condition, no replacing medical care, no guaranteed results, never segment people by a health condition; financial_return = savings, payback and returns only as estimates with their assumptions (โดยประมาณ, ประมาณการ), never guaranteed payback, a zero electricity bill or a guaranteed buyback; regulated_finance = never guaranteed or risk-free returns.',
  );
  return lines.join('\n');
}
