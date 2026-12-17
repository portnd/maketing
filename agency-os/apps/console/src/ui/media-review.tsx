import type { ReactNode } from 'react';
import type { MediaReviewState } from '../server/api/content-media-client';
import { Badge } from './components';
import { formatDateTime } from './format';

/** Where the quality review of a post's files stands (ADR 0054), for the team only. */

const STATUS: Readonly<
  Record<
    MediaReviewState['status'],
    { readonly label: string; readonly tone: 'neutral' | 'success' | 'warning' | 'danger' }
  >
> = {
  not_needed: { label: 'ไม่ต้องตรวจ', tone: 'neutral' },
  missing: { label: 'ยังไม่ได้ตรวจ', tone: 'warning' },
  outdated: { label: 'ไฟล์เปลี่ยน ต้องตรวจใหม่', tone: 'warning' },
  needs_work: { label: 'ต้องแก้ก่อน', tone: 'danger' },
  awaiting_listener: { label: 'ภาพผ่านแล้ว รอคนฟังเสียง', tone: 'warning' },
  passed: { label: 'ผ่านแล้ว', tone: 'success' },
};

const CRITERIA = [
  ['idea', 'ไอเดีย'],
  ['composition', 'องค์ประกอบภาพ'],
  ['typography', 'ตัวหนังสือ'],
  ['colour', 'สี'],
  ['finish', 'ความเรียบร้อย'],
  ['brand_fit', 'เข้ากับแบรนด์'],
  ['pacing', 'จังหวะการเล่า'],
] as const;

const SOUND: Readonly<Record<'good' | 'bad' | 'not_heard', string>> = {
  good: 'เสียงผ่าน',
  bad: 'เสียงยังไม่ดี',
  not_heard: 'ยังไม่มีใครฟังเสียง',
};

export function MediaReviewSummary({ review }: { readonly review: MediaReviewState }): ReactNode {
  const { label, tone } = STATUS[review.status];
  const { latest } = review;
  return (
    <div className="space-y-3 text-sm text-slate-700">
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone={tone}>{label}</Badge>
        {latest === undefined
          ? 'งานออกแบบ ภาพจาก AI และวิดีโอทุกชิ้นต้องผ่านการตรวจก่อนส่งให้อนุมัติ'
          : `${latest.reviewer === 'agent' ? 'ตรวจโดย Claude' : 'ตรวจโดยทีมงาน'} ${formatDateTime(latest.createdAt)}`}
      </p>
      {latest === undefined ? null : (
        <>
          {latest.scores === undefined ? null : (
            <dl className="flex flex-wrap gap-x-5 gap-y-1" aria-label="คะแนน">
              {CRITERIA.filter(([key]) => latest.scores?.[key] !== undefined).map(([key, name]) => (
                <div key={key} className="flex gap-1">
                  <dt className="text-slate-500">{name}</dt>
                  <dd className="font-medium">{latest.scores?.[key]}/5</dd>
                </div>
              ))}
            </dl>
          )}
          {latest.sound === 'none' ? null : <p>{SOUND[latest.sound]}</p>}
          {latest.note === undefined ? null : <p className="whitespace-pre-line">{latest.note}</p>}
          {latest.fixes.length === 0 ? null : (
            <ul className="list-disc space-y-1 pl-5" aria-label="สิ่งที่ต้องแก้">
              {latest.fixes.map((fix) => (
                <li key={fix}>{fix}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
