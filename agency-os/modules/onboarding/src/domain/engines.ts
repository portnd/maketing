/**
 * The engines Agency OS runs for a brand (ACTION_PLAN §8.13, ADR 0031, ADR 0049): the Data
 * Requirement Registry groups requirements by engine and a business-model playbook orders them.
 * The order here is the registry's own (and the order a brand without a business model sees).
 */
export const ENGINES = [
  'brand_brain',
  'research',
  'content',
  'pipeline',
  'web',
  'reporting',
  'media',
  'conversation',
  'local_search',
  'booking',
  'compliance',
] as const;
export type Engine = (typeof ENGINES)[number];

export const ENGINE_LABELS: Readonly<Record<Engine, string>> = {
  brand_brain: 'Brand Brain (ความรู้ของแบรนด์)',
  research: 'วิจัยแบรนด์ (ตลาดและกลุ่มลูกค้า)',
  content: 'คอนเทนต์',
  pipeline: 'ติดตามลูกค้าและใบเสนอราคา (Pipeline)',
  web: 'เว็บไซต์',
  reporting: 'รายงานผล',
  media: 'โฆษณา (Media)',
  conversation: 'แชตกับลูกค้า (LINE)',
  local_search: 'ค้นหาในพื้นที่ (Google Business Profile)',
  booking: 'ระบบจอง',
  compliance: 'กฎหมายและคำกล่าวอ้าง',
};
