import Link from 'next/link';
import type { ReactNode } from 'react';
import type { ProfileSummary } from '../server/api/client';
import { GO_CLASS, Icon, ICON } from './components';

/**
 * Whether the brand's work can go to review. A piece is checked against the approved profile when
 * it is submitted, so without one every finished piece stops there.
 */
export type ProfileGate =
  | { readonly state: 'approved' }
  | { readonly state: 'draft'; readonly version: number }
  | { readonly state: 'none' };

export function profileGate(
  profiles: readonly Pick<ProfileSummary, 'version' | 'status'>[],
): ProfileGate {
  if (profiles.some((profile) => profile.status === 'approved')) return { state: 'approved' };
  const drafts = profiles.filter((profile) => profile.status === 'draft');
  if (drafts.length === 0) return { state: 'none' };
  return { state: 'draft', version: Math.max(...drafts.map((profile) => profile.version)) };
}

/** Where to press next: the newest draft, or the list when there is none yet. */
export function profileGateHref(profiles: string, gate: ProfileGate): string {
  return gate.state === 'draft' ? `${profiles}/${String(gate.version)}` : profiles;
}

/** The notice for a brand whose work cannot go to review yet; nothing once a profile is approved. */
export function ProfileWaiting({
  gate,
  profiles,
  mayApprove,
}: {
  readonly gate: ProfileGate;
  /** The brand's profiles page. */
  readonly profiles: string;
  readonly mayApprove: boolean;
}): ReactNode {
  if (gate.state === 'approved') return null;
  const draft = gate.state === 'draft';
  return (
    <section
      aria-label="โปรไฟล์แบรนด์ยังไม่ได้อนุมัติ"
      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-warn-soft px-5 py-4"
    >
      <div className="max-w-prose">
        <p className="font-semibold text-warn">
          {draft ? 'โปรไฟล์แบรนด์ยังไม่ได้อนุมัติ' : 'แบรนด์นี้ยังไม่มีโปรไฟล์'}
        </p>
        <p className="text-sm text-ink">
          งานที่ผลิตเสร็จจะส่งตรวจไม่ได้ จนกว่าจะมีโปรไฟล์ที่อนุมัติแล้ว
          {draft && !mayApprove ? ' ให้คนที่อนุมัติได้เปิดดูและอนุมัติ' : ''}
        </p>
      </div>
      <Link href={profileGateHref(profiles, gate)} className={GO_CLASS}>
        {draft ? (mayApprove ? 'ตรวจและอนุมัติโปรไฟล์' : 'ดูโปรไฟล์') : 'ไปหน้าโปรไฟล์'}
        <Icon path={ICON.forward} />
      </Link>
    </section>
  );
}
