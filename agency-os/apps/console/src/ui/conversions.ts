/**
 * The closed set of conversions (ADR 0049), copied from the onboarding contract because the
 * Console imports no module package; `conversions.test.ts` pins it to the API contract. Which
 * of them a brand may use is its business-model playbook's rule, checked by the API.
 */

/** Every lead conversion a consumer audience can convert by, under some playbook. */
export const B2C_CONVERSIONS = [
  'line_add',
  'booking_request',
  'quote_request',
  'phone_call',
  'form_lead',
  'purchase',
] as const;
export type B2cConversion = (typeof B2C_CONVERSIONS)[number];

/** Every lead conversion a business audience can convert by, under some playbook. */
export const B2B_CONVERSIONS = ['b2b_quote', 'line_add', 'phone_call', 'form_lead'] as const;
export type B2bConversion = (typeof B2B_CONVERSIONS)[number];

/** Thai names of every conversion, `awareness` (a content goal only) included. */
export const CONVERSION_LABELS: Readonly<Record<string, string>> = {
  line_add: 'เพิ่มเพื่อน LINE',
  booking_request: 'ขอจอง',
  quote_request: 'ขอใบเสนอราคา',
  b2b_quote: 'ขอใบเสนอราคา (องค์กร)',
  phone_call: 'โทรติดต่อ',
  form_lead: 'กรอกฟอร์มให้ติดต่อกลับ',
  purchase: 'สั่งซื้อ',
  awareness: 'สร้างการรับรู้',
};

/** The Thai name of a conversion, or the value itself when it is unknown. */
export function conversionLabel(value: string): string {
  return CONVERSION_LABELS[value] ?? value;
}
