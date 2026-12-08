/**
 * The notices a customer agrees to in the LIFF app (ADR 0051 §10). The version is stored with
 * every intake, so changing a word means a new version and a new review. The brand's name and
 * contact come from the channel at display time; the text never names a brand.
 *
 * TO VERIFY (owner: founder, before go-live): the wording, and the 12-month retention for
 * surveys that never reach a quote.
 */
export const CONSENT_VERSION = '2026-12-09';

export const INTAKE_CONSENT_TH = [
  'เราจะเก็บตำแหน่งบ้าน ข้อมูลหลังคา การใช้ไฟฟ้า และคำตอบของคุณ เพื่อให้วิศวกรประเมินระบบโซล่าเซลล์และติดต่อกลับทาง LINE เท่านั้น',
  'เราจะไม่ขายหรือส่งข้อมูลนี้ให้ผู้อื่น และจะลบข้อมูลภายใน 12 เดือนหากไม่ได้ทำใบเสนอราคา',
  'คุณขอดู แก้ไข หรือลบข้อมูลได้ทุกเมื่อ โดยพิมพ์แจ้งในแชตนี้',
] as const;

export const PEA_LOOKUP_CONSENT_TH =
  'อนุญาตให้ใช้หมายเลขผู้ใช้ไฟฟ้า (CA) และรหัสเครื่องวัด (PEA No) ดึงประวัติการใช้ไฟฟ้าย้อนหลังจากเว็บไซต์ของการไฟฟ้าส่วนภูมิภาค (กฟภ.) เพื่อใช้ประเมินระบบนี้';
