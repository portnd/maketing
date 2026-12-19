import type { ReactNode } from 'react';
import type { FormState } from '../server/actions/form-state';
import type { Promotion, PromotionState } from '../server/api/client';
import { CHIP_CLASS, EmptyState, ICON, Icon } from './components';
import { ActionButton } from './forms/action-button';
import type { FormAction } from './forms/use-action-form';
import { formatDate } from './format';

/** What each state is called for the shop, and how it is marked. */
const STATE: Readonly<
  Record<PromotionState, { readonly label: string; readonly tone: 'success' | 'info' | 'neutral' }>
> = {
  running: { label: 'ใช้อยู่ตอนนี้', tone: 'success' },
  upcoming: { label: 'ยังไม่เริ่ม', tone: 'info' },
  ended: { label: 'หมดเวลาแล้ว', tone: 'neutral' },
  off: { label: 'ปิดแล้ว', tone: 'neutral' },
};

const ORIGIN: Readonly<Record<Promotion['origin'], string>> = {
  client: 'ร้านเพิ่มเอง',
  team: 'ทีมงานเพิ่ม',
  found: 'พบจากโพสต์เก่าของร้าน',
};

/** When it runs, in the shop's words: from a day, to a day or with no end. */
export function promotionDates(promotion: Pick<Promotion, 'startsOn' | 'endsOn'>): string {
  const from = formatDate(promotion.startsOn);
  return promotion.endsOn === undefined
    ? `เริ่ม ${from} · ยังไม่กำหนดวันจบ`
    : `${from} – ${formatDate(promotion.endsOn)}`;
}

/** The groups a shop owner looks for: what runs, what is coming, what is over. */
export function promotionGroups(promotions: readonly Promotion[]): {
  readonly now: readonly Promotion[];
  readonly coming: readonly Promotion[];
  readonly past: readonly Promotion[];
} {
  return {
    now: promotions.filter(({ state }) => state === 'running'),
    coming: promotions.filter(({ state }) => state === 'upcoming'),
    past: promotions.filter(({ state }) => state === 'ended' || state === 'off'),
  };
}

const DOT = { success: 'bg-ok', info: 'bg-ink', neutral: 'bg-muted' } as const;

function Switch({
  promotion,
  switchAction,
}: {
  readonly promotion: Promotion;
  readonly switchAction: (active: boolean) => FormAction<FormState>;
}): ReactNode {
  return promotion.active ? (
    <ActionButton
      action={switchAction(false)}
      label="ปิดโปรนี้"
      pendingLabel="กำลังปิด…"
      variant="secondary"
    />
  ) : (
    <ActionButton
      action={switchAction(true)}
      label="เปิดอีกครั้ง"
      pendingLabel="กำลังเปิด…"
      variant="secondary"
    />
  );
}

function SourceLink({ url }: { readonly url: string }): ReactNode {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={CHIP_CLASS}>
      ดูโพสต์
      <Icon path={ICON.out} className="size-4" />
    </a>
  );
}

/** An offer that runs or is about to: the offer large, when it runs and where it came from below. */
function PromotionCard({
  promotion,
  switchAction,
}: {
  readonly promotion: Promotion;
  readonly switchAction?: ((active: boolean) => FormAction<FormState>) | undefined;
}): ReactNode {
  const state = STATE[promotion.state];
  return (
    <li className="flex flex-col rounded-2xl border border-line bg-panel">
      <div className="flex-1 space-y-3 p-5">
        <p className="flex items-center gap-2 text-sm font-medium text-ink">
          <span aria-hidden="true" className={`size-2 rounded-full ${DOT[state.tone]}`} />
          {state.label}
        </p>
        <h4 className="text-2xl font-semibold break-words">{promotion.name}</h4>
        <p className="text-lg break-words whitespace-pre-line text-ink">{promotion.offer}</p>
      </div>
      <div className="space-y-3 border-t border-line p-5">
        <p className="flex items-center gap-2 text-sm text-ink">
          <Icon path={ICON.calendar} className="size-4 shrink-0 text-muted" />
          {promotionDates(promotion)}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            {ORIGIN[promotion.origin]}
            {promotion.sourceUrl === undefined ? null : <SourceLink url={promotion.sourceUrl} />}
          </p>
          {switchAction === undefined ? null : (
            <Switch promotion={promotion} switchAction={switchAction} />
          )}
        </div>
      </div>
    </li>
  );
}

/** An offer that is over: one quiet row, kept to look back on or to switch on again. */
function PastRow({
  promotion,
  switchAction,
}: {
  readonly promotion: Promotion;
  readonly switchAction?: ((active: boolean) => FormAction<FormState>) | undefined;
}): ReactNode {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
      <div className="min-w-0 flex-1 space-y-1">
        <h4 className="font-semibold break-words">{promotion.name}</h4>
        <p className="text-sm break-words text-muted">
          {STATE[promotion.state].label} · {promotionDates(promotion)}
        </p>
      </div>
      {promotion.sourceUrl === undefined ? null : <SourceLink url={promotion.sourceUrl} />}
      {switchAction === undefined ? null : (
        <Switch promotion={promotion} switchAction={switchAction} />
      )}
    </li>
  );
}

function Group({
  title,
  hint,
  promotions,
  switchFor,
  past = false,
}: {
  readonly title: string;
  readonly hint?: string;
  readonly promotions: readonly Promotion[];
  readonly switchFor:
    ((promotion: Promotion) => (active: boolean) => FormAction<FormState>) | undefined;
  readonly past?: boolean;
}): ReactNode {
  if (promotions.length === 0) return null;
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-2xl font-semibold">
          {title} <span className="text-muted tabular-nums">{promotions.length}</span>
        </h3>
        {hint === undefined ? null : <p className="text-sm text-muted">{hint}</p>}
      </div>
      {past ? (
        <ul className="divide-y divide-line rounded-2xl border border-line bg-panel px-5">
          {promotions.map((promotion) => (
            <PastRow
              key={promotion.id}
              promotion={promotion}
              switchAction={switchFor?.(promotion)}
            />
          ))}
        </ul>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {promotions.map((promotion) => (
            <PromotionCard
              key={promotion.id}
              promotion={promotion}
              switchAction={switchFor?.(promotion)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The brand's offers for the shop (ADR 0058): what runs now first, then what is coming and what is
 * over. Whoever may change them gets the switch on each; nothing is ever deleted.
 */
export function PromotionsView({
  promotions,
  switchFor,
}: {
  readonly promotions: readonly Promotion[];
  /** Absent for a reader who may only look. */
  readonly switchFor?: (promotion: Promotion) => (active: boolean) => FormAction<FormState>;
}): ReactNode {
  if (promotions.length === 0) {
    return <EmptyState>ยังไม่มีโปรโมชั่น เพิ่มโปรแรกของร้านได้เลย</EmptyState>;
  }
  const { now, coming, past } = promotionGroups(promotions);
  return (
    <div className="space-y-8">
      {now.length === 0 ? (
        <EmptyState>ตอนนี้ไม่มีโปรที่ใช้อยู่ ทีมงานจะไม่พูดถึงโปรในงานใหม่</EmptyState>
      ) : (
        <Group
          title="ใช้อยู่ตอนนี้"
          hint="ทีมงานใช้เฉพาะโปรเหล่านี้ในงานใหม่"
          promotions={now}
          switchFor={switchFor}
        />
      )}
      <Group title="กำลังจะเริ่ม" promotions={coming} switchFor={switchFor} />
      <Group
        title="หมดแล้ว หรือปิดแล้ว"
        hint="เก็บไว้ดูย้อนหลัง เปิดใหม่ได้ทุกเมื่อ"
        promotions={past}
        switchFor={switchFor}
        past
      />
    </div>
  );
}
