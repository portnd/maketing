import type { GapDocumentStatus, Question, TopicStatus } from '../server/api/feedback-client';

/** Thai names for the Feedback Loop's API enums (ADR 0038); unknown values show as-is. */
function lookup<K extends string>(table: Readonly<Record<K, string>>, value: string): string {
  return (table as Readonly<Record<string, string>>)[value] ?? value;
}

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const TOPIC_STATUS: Readonly<Record<TopicStatus, string>> = {
  open: 'ยังไม่มีเอกสาร',
  drafting: 'กำลังร่างเอกสาร',
  in_review: 'รอตรวจเอกสาร',
  resolved: 'เข้า Brand Brain แล้ว',
  dismissed: 'ปิดเรื่องแล้ว',
};

const DOCUMENT_STATUS: Readonly<Record<GapDocumentStatus, string>> = {
  draft: 'ฉบับร่าง',
  in_review: 'รอตรวจ',
  changes_requested: 'ขอให้แก้ไข',
  approved: 'อนุมัติแล้ว',
  discarded: 'ยกเลิกแล้ว',
};

const CHANNEL: Readonly<Record<Question['channel'], string>> = {
  claude_chat: 'แชต Claude',
  line: 'LINE OA',
  web: 'เว็บไซต์',
  console: 'Ops Console',
  other: 'ช่องทางอื่น',
};

export const topicStatusLabel = (value: string): string => lookup(TOPIC_STATUS, value);
export const gapDocumentStatusLabel = (value: string): string => lookup(DOCUMENT_STATUS, value);
export const questionChannelLabel = (value: string): string => lookup(CHANNEL, value);

/** The board's columns, in the order a topic moves through them. */
export const TOPIC_COLUMNS: readonly TopicStatus[] = [
  'open',
  'drafting',
  'in_review',
  'resolved',
  'dismissed',
];

/** Badge tone per status: what waits for a person stands out. */
export const TOPIC_TONE: Readonly<Record<TopicStatus, Tone>> = {
  open: 'info',
  drafting: 'neutral',
  in_review: 'warning',
  resolved: 'success',
  dismissed: 'neutral',
};

export const DOCUMENT_TONE: Readonly<Record<GapDocumentStatus, Tone>> = {
  draft: 'neutral',
  in_review: 'warning',
  changes_requested: 'danger',
  approved: 'success',
  discarded: 'neutral',
};
