import type {
  ContentAction,
  ContentChannel,
  ContentFormat,
  ContentItem,
  ContentStatus,
  GuardrailFinding,
} from '../server/api/client';
import type { ProductionBasis, ProductionStyle } from '../server/api/content-production-client';
import { formatDateTime } from './format';

/** Thai names for the Content Engine's API enums; unknown values show as-is. */
function lookup<K extends string>(table: Readonly<Record<K, string>>, value: string): string {
  return (table as Readonly<Record<string, string>>)[value] ?? value;
}

/** The styles' names as the founder uses them: English, with the Thai in brackets. */
const STYLE: Readonly<Record<ProductionStyle, { readonly name: string; readonly label: string }>> =
  {
    'cutout-poster': { name: 'Cutout Poster', label: 'Cutout Poster (โปสเตอร์ตัดแปะ)' },
    'doodle-room': { name: 'Doodle Room', label: 'Doodle Room (ห้องวาดมือ)' },
    'cover-story': { name: 'Cover Story', label: 'Cover Story (ปกนิตยสาร)' },
    'swatch-deck': { name: 'Swatch Deck', label: 'Swatch Deck (การ์ดเฉดสี)' },
    'photo-pinboard': { name: 'Photo Pinboard', label: 'Photo Pinboard (บอร์ดรูปโพลารอยด์)' },
    'grid-reveal': { name: 'Grid Reveal', label: 'Grid Reveal (ตารางเปิดทีละช่อง)' },
    'type-beat': { name: 'Type Beat', label: 'Type Beat (ตัวหนังสือตามจังหวะ)' },
    'chat-bubble': { name: 'Chat Bubble', label: 'Chat Bubble (แชทกับร้าน)' },
    'film-strip': { name: 'Film Strip', label: 'Film Strip (แถบฟิล์ม)' },
  };

/** A style with its Thai, for a choice; unknown values show as-is. */
export const styleLabel = (value: string): string =>
  (STYLE as Readonly<Record<string, { label: string }>>)[value]?.label ?? value;
/** A style's short name, for a line of status. */
export const styleName = (value: string): string =>
  (STYLE as Readonly<Record<string, { name: string }>>)[value]?.name ?? value;

/** What a piece starts from: the label on the choice, and the short form for a line of status. */
const BASIS: Readonly<Record<ProductionBasis, { readonly label: string; readonly short: string }>> =
  {
    template: { label: 'แม่แบบ', short: 'จากแม่แบบ' },
    new: { label: 'สร้างใหม่ทั้งหมด', short: 'สร้างใหม่' },
  };

/** Said under the template choice: an order is never refused for want of a template. */
export const TEMPLATE_HINT = 'ถ้าไม่มีแม่แบบที่เข้ากัน Claude จะสร้างใหม่';

/** A basis as the order choice names it; unknown values show as-is. */
export const basisLabel = (value: string): string =>
  (BASIS as Readonly<Record<string, { label: string }>>)[value]?.label ?? value;
/** A basis in short, for a line of status. */
export const basisShort = (value: string): string =>
  (BASIS as Readonly<Record<string, { short: string }>>)[value]?.short ?? value;

const FORMAT: Readonly<Record<ContentFormat, string>> = {
  carousel: 'Carousel (หลายภาพ)',
  reel_script: 'สคริปต์ Reel / คลิปสั้น',
  caption: 'แคปชัน',
  story: 'Story',
  blog_post: 'บทความบล็อก',
  linkedin_post: 'โพสต์ LinkedIn',
  gbp_post: 'โพสต์ Google Business Profile',
  media_set: 'ชุดไฟล์ (คลิป ฟีด สตอรี่)',
};

const CHANNEL: Readonly<Record<ContentChannel, string>> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  google_business: 'Google Business Profile',
  website: 'เว็บไซต์',
  line: 'LINE OA',
  multi: 'หลายช่องทาง',
};

const STATUS: Readonly<Record<ContentStatus, string>> = {
  idea: 'อยู่ในคิวผลิต',
  draft: 'กำลังผลิต',
  in_review: 'รอเราตรวจ',
  client_review: 'รอลูกค้าอนุมัติ',
  approved: 'พร้อมใช้',
  changes_requested: 'ต้องแก้',
  scheduled: 'ตั้งเวลาแล้ว',
  published: 'เผยแพร่แล้ว',
  archived: 'เก็บเข้าคลัง',
};

const AUDIENCE: Readonly<Record<'b2c' | 'b2b', string>> = {
  b2c: 'ลูกค้าทั่วไป (B2C)',
  b2b: 'องค์กร (B2B)',
};

const LANGUAGE: Readonly<Record<'th' | 'en', string>> = { th: 'ไทย', en: 'อังกฤษ' };

const ACTION: Readonly<Record<ContentAction, string>> = {
  start_draft: 'เริ่มเขียนฉบับร่าง',
  submit: 'ส่งตรวจ',
  pass_to_client: 'ส่งให้ลูกค้าอนุมัติ',
  approve: 'อนุมัติ',
  request_changes: 'ขอให้แก้ไข',
  schedule: 'ตั้งเวลา',
  unschedule: 'ยกเลิกการตั้งเวลา',
  publish: 'บันทึกว่าเผยแพร่แล้ว',
  archive: 'เก็บเข้าคลัง',
  revise: 'นำกลับมาแก้ไข',
};

const FINDING_KIND: Readonly<Record<GuardrailFinding['kind'], string>> = {
  prohibited_claim: 'คำกล่าวอ้างต้องห้าม',
  avoid_term: 'คำที่แบรนด์เลี่ยง',
  pack_claim: 'คำกล่าวอ้างที่กฎของธุรกิจนี้ห้าม',
  unframed_estimate: 'ตัวเลขประหยัด/คืนทุนที่ไม่ได้บอกว่าเป็นค่าประมาณ',
};

const FIELD: Readonly<Record<GuardrailFinding['field'], string>> = {
  title: 'หัวข้อ',
  body: 'เนื้อหา',
  hashtags: 'แฮชแท็ก',
  media_notes: 'บันทึกสื่อ',
};

/** The lead action an item is made to drive (ADR 0040; the closed conversion set, ADR 0049). */
const GOAL: Readonly<Record<NonNullable<ContentItem['goal']>, string>> = {
  line_add: 'เพิ่มเพื่อน LINE',
  booking_request: 'ขอจอง',
  quote_request: 'ขอใบเสนอราคา',
  b2b_quote: 'ขอใบเสนอราคา (B2B)',
  phone_call: 'โทรติดต่อ',
  form_lead: 'กรอกฟอร์มให้ติดต่อกลับ',
  purchase: 'สั่งซื้อ',
  awareness: 'สร้างการรับรู้',
};

const HOOK_TYPE: Readonly<Record<NonNullable<ContentItem['hookType']>, string>> = {
  question: 'คำถาม',
  number: 'ตัวเลข',
  story: 'เล่าเรื่อง',
  myth: 'แก้ความเชื่อผิด',
  how_to: 'วิธีทำ',
  trend: 'ตามเทรนด์',
  offer: 'ข้อเสนอ',
  social_proof: 'เสียงจากลูกค้า',
  other: 'อื่น ๆ',
};

export const contentFormatLabel = (value: string): string => lookup(FORMAT, value);
/**
 * The same formats and channels in a shop owner's words, for the Client Portal: what the piece is
 * and where it goes, without the team's working terms ("สคริปต์ Reel", "Carousel").
 */
const CLIENT_FORMAT: Readonly<Record<ContentFormat, string>> = {
  carousel: 'ภาพชุด',
  reel_script: 'คลิป',
  caption: 'โพสต์',
  story: 'สตอรี่',
  blog_post: 'บทความ',
  linkedin_post: 'โพสต์',
  gbp_post: 'โพสต์',
  media_set: 'ชุดคลิปและภาพ',
};
const CLIENT_CHANNEL: Readonly<Record<ContentChannel, string>> = {
  ...CHANNEL,
  google_business: 'Google Maps',
  line: 'LINE',
};
export const clientFormatLabel = (value: string): string => lookup(CLIENT_FORMAT, value);
export const clientChannelLabel = (value: string): string => lookup(CLIENT_CHANNEL, value);

/** One line under a piece's name for the client: what it is, where it goes, and when if planned. */
export function clientAbout(
  item: Pick<ContentItem, 'format' | 'channel'> & { readonly plannedAt?: string | undefined },
): string {
  const what = `${clientFormatLabel(item.format)} · ${clientChannelLabel(item.channel)}`;
  return item.plannedAt === undefined ? what : `${what} · ลง ${formatDateTime(item.plannedAt)}`;
}

export const contentGoalLabel = (value: string): string => lookup(GOAL, value);
export const hookTypeLabel = (value: string): string => lookup(HOOK_TYPE, value);
export const contentChannelLabel = (value: string): string => lookup(CHANNEL, value);
export const contentStatusLabel = (value: string): string => lookup(STATUS, value);
export const contentAudienceLabel = (value: string): string => lookup(AUDIENCE, value);
export const contentLanguageLabel = (value: string): string => lookup(LANGUAGE, value);
export const contentActionLabel = (value: string): string => lookup(ACTION, value);
export const findingKindLabel = (value: string): string => lookup(FINDING_KIND, value);
export const findingFieldLabel = (value: string): string => lookup(FIELD, value);

/** Badge tone per status: what needs a person stands out. */
export const STATUS_TONE: Readonly<
  Record<ContentStatus, 'neutral' | 'success' | 'warning' | 'danger' | 'info'>
> = {
  idea: 'neutral',
  draft: 'neutral',
  in_review: 'warning',
  client_review: 'info',
  approved: 'success',
  changes_requested: 'danger',
  scheduled: 'info',
  published: 'success',
  archived: 'neutral',
};
