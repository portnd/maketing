import Link from 'next/link';
import type { ReactNode } from 'react';
import type { FormState } from '../server/actions/form-state';
import type {
  ChannelAccount,
  ItemPublishing,
  PostingChannel,
  PostingProblem,
} from '../server/api/content-publishing-client';
import { postErrorText, postProblemText } from '../server/content/publishing-messages';
import { Badge, EmptyState } from './components';
import { formatDateTime } from './format';
import { ActionButton } from './forms/action-button';
import type { FormAction } from './forms/use-action-form';

/** Posting to a brand's channels (ADR 0053 §4): the accounts, what waits for a person, one item. */

const CHANNEL_NAME: Readonly<Record<PostingChannel, string>> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
};

export function ChannelAccounts({
  accounts,
  switchAction,
}: {
  readonly accounts: readonly ChannelAccount[];
  /** Undefined for members who may look but not switch. */
  readonly switchAction?: (channel: PostingChannel, on: boolean) => FormAction<FormState>;
}): ReactNode {
  if (accounts.length === 0) return <EmptyState>ยังไม่ได้เชื่อมเพจ</EmptyState>;
  return (
    <ul className="divide-y divide-slate-200" aria-label="ช่องทางที่เชื่อมไว้">
      {accounts.map((account) => (
        <li key={account.channel} className="flex flex-wrap items-center gap-3 py-4">
          <div className="min-w-0 basis-full space-y-1 sm:flex-1">
            <p className="font-medium text-slate-900">
              {CHANNEL_NAME[account.channel]} · {account.displayName}
            </p>
            <p className="text-sm text-slate-600">
              {account.lastError === undefined
                ? account.autoPost
                  ? `โพสต์ให้เฉพาะรายการที่ตั้งเวลาไว้หลัง ${formatDateTime(account.autoPostSince)}`
                  : 'ยังไม่โพสต์ให้ จนกว่าจะเปิด'
                : postErrorText(account.lastError)}
            </p>
          </div>
          <Badge
            tone={
              account.status === 'needs_attention'
                ? 'danger'
                : account.autoPost
                  ? 'success'
                  : 'neutral'
            }
          >
            {account.status === 'needs_attention'
              ? 'ต้องเชื่อมใหม่'
              : account.autoPost
                ? 'โพสต์อัตโนมัติ'
                : 'ปิดอยู่'}
          </Badge>
          {switchAction === undefined ? null : (
            <ActionButton
              action={switchAction(account.channel, !account.autoPost)}
              label={account.autoPost ? 'ปิดโพสต์อัตโนมัติ' : 'เปิดโพสต์อัตโนมัติ'}
              pendingLabel="กำลังบันทึก…"
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/** Posts that did not go out, or may have: each needs a person. */
export function PostingProblems({
  problems,
  itemHref,
}: {
  readonly problems: readonly PostingProblem[];
  readonly itemHref: (itemId: string) => string;
}): ReactNode {
  return (
    <ul className="space-y-3" aria-label="โพสต์ที่ต้องดู">
      {problems.map((problem) => (
        <li key={problem.itemId} className="text-sm">
          <Link href={itemHref(problem.itemId)} className="font-medium text-sky-700 underline">
            {problem.title}
          </Link>
          <span className="text-slate-600">
            {' '}
            · {CHANNEL_NAME[problem.channel]} · {formatDateTime(problem.plannedAt)} ·{' '}
            {postErrorText(problem.error)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function outlook(publishing: ItemPublishing): { tone: 'success' | 'warning'; text: string } {
  const { account, problem } = publishing;
  if (publishing.willPost) return { tone: 'success', text: 'ระบบจะโพสต์ให้ตามเวลาที่ตั้งไว้' };
  if (problem !== undefined) return { tone: 'warning', text: postProblemText(problem) };
  if (account === undefined) return { tone: 'warning', text: 'ยังไม่ได้เชื่อมช่องทางนี้ ต้องโพสต์เอง' };
  if (account.status === 'needs_attention') {
    return { tone: 'warning', text: postErrorText(account.lastError ?? '') };
  }
  return {
    tone: 'warning',
    text: account.autoPost
      ? 'ตั้งเวลาไว้ก่อนเปิดโพสต์อัตโนมัติ ระบบจึงไม่โพสต์ให้ ตั้งเวลาใหม่ถ้าต้องการ'
      : 'ปิดโพสต์อัตโนมัติอยู่ ต้องโพสต์เอง',
  };
}

const STATUS: Readonly<
  Record<NonNullable<ItemPublishing['publication']>['status'], readonly [string, string]>
> = {
  preparing: ['กำลังเตรียมส่ง', 'bg-sky-50 text-sky-900'],
  sending: ['กำลังส่งขึ้นเพจ', 'bg-sky-50 text-sky-900'],
  published: ['ขึ้นแล้ว', 'bg-green-50 text-green-800'],
  failed: ['ไม่ได้โพสต์', 'bg-red-50 text-red-800'],
  needs_check: ['รอคนตรวจ', 'bg-amber-50 text-amber-900'],
  cancelled: ['ยกเลิกแล้ว', 'bg-slate-100 text-slate-700'],
};

/** One item: the exact words that go out, whether they will, and what happened last. */
export function ItemPublishingCard({
  publishing,
  notPostedAction,
}: {
  readonly publishing: ItemPublishing;
  readonly notPostedAction: FormAction<FormState>;
}): ReactNode {
  const { publication, text } = publishing;
  const settled = publication?.status === 'published';
  const next = outlook(publishing);
  return (
    <div className="space-y-4">
      {publication === undefined || publication.status === 'cancelled' ? null : (
        <div
          role={publication.status === 'needs_check' ? 'alert' : undefined}
          className={`space-y-2 rounded-md px-3 py-2 text-sm ${STATUS[publication.status][1]}`}
        >
          <p>
            {STATUS[publication.status][0]}
            {publication.error === undefined ? '' : `: ${postErrorText(publication.error)}`}
            {publication.status === 'preparing' && publication.retryAt !== undefined
              ? ` ลองอีกครั้ง ${formatDateTime(publication.retryAt)}`
              : ''}
          </p>
          {publication.status === 'needs_check' ? (
            <>
              <p>ถ้าโพสต์ขึ้นแล้ว ใส่ลิงก์ในช่อง “เผยแพร่แล้ว” ถ้าไม่ขึ้น กดปุ่มนี้ ระบบจะไม่โพสต์ซ้ำเอง</p>
              <ActionButton action={notPostedAction} label="ดูแล้ว ไม่ขึ้น" pendingLabel="กำลังบันทึก…" />
            </>
          ) : null}
        </div>
      )}
      {settled || publication?.status === 'needs_check' ? null : (
        <p
          className={next.tone === 'success' ? 'text-sm text-green-800' : 'text-sm text-amber-900'}
        >
          {next.text}
        </p>
      )}
      {text === '' ? null : (
        <div className="space-y-1">
          <p className="text-xs text-slate-500">ข้อความที่จะขึ้นจริง</p>
          <p className="rounded-md bg-slate-50 p-3 text-sm whitespace-pre-wrap text-slate-900">
            {text}
          </p>
        </div>
      )}
    </div>
  );
}
