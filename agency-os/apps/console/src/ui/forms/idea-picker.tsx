'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import type { ContentIdea, IdeaGroup } from '../../server/api/content-production-client';
import type { FormState } from '../../server/actions/form-state';
import { Button } from '../components';
import { FormNotice } from './form-notice';
import { useActionForm, type FormAction } from './use-action-form';

const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/** Ideas per customer group; ticking some and pressing once is all an order takes (ADR 0058). */
export function IdeaPicker({
  groups,
  action,
  base,
}: {
  readonly groups: readonly IdeaGroup[];
  readonly action: FormAction<FormState>;
  /** The content page's address, for the pieces already ordered. */
  readonly base: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, undefined, null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  // A refresh may have brought other ideas, or somebody else ordered one meanwhile.
  const free = (group: IdeaGroup) => group.ideas.filter((idea) => idea.itemId === undefined);
  const count = groups.flatMap(free).filter((idea) => ticked.has(idea.id)).length;

  function set(ids: readonly string[], on: boolean): void {
    setTicked((before) => {
      const after = new Set(before);
      for (const id of ids) {
        if (on) after.add(id);
        else after.delete(id);
      }
      return after;
    });
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} aria-label="เลือกคอนเทนต์" className="space-y-10">
      {groups.map((group) => {
        const open = free(group).map((idea) => idea.id);
        const all = open.length > 0 && open.every((id) => ticked.has(id));
        return (
          <fieldset key={group.name} className="min-w-0">
            <legend className="float-left mb-3 text-xl leading-snug font-semibold">
              {group.name}
            </legend>
            {open.length < 2 ? null : (
              <button
                type="button"
                onClick={() => {
                  set(open, !all);
                }}
                className="float-right min-h-11 text-muted underline hover:text-ink"
              >
                {all ? 'ไม่เลือกกลุ่มนี้' : 'เลือกทั้งกลุ่ม'}
              </button>
            )}
            <ul className="clear-both grid gap-3 sm:grid-cols-2 app:grid-cols-3">
              {group.ideas.map((idea) => (
                <Idea
                  key={idea.id}
                  idea={idea}
                  base={base}
                  ticked={ticked.has(idea.id)}
                  onTick={(on) => {
                    set([idea.id], on);
                  }}
                />
              ))}
            </ul>
          </fieldset>
        );
      })}
      {/* With something ticked the order button follows the thumb: in the dock's place on a phone,
          above the dock on a wide screen (ADR 0057). */}
      <div
        data-decide={count > 0 ? '' : undefined}
        className={`z-10 flex flex-wrap items-center gap-x-5 gap-y-2 border-line bg-film py-3 ${
          count > 0
            ? 'sticky bottom-0 border-t max-sm:-mx-4 max-sm:px-4 sm:bottom-24 sm:rounded-2xl sm:border sm:px-5'
            : 'border-t'
        }`}
      >
        <p aria-live="polite" className="grow">
          {count === 0 ? 'แตะคอนเทนต์ที่อยากให้ทำ เลือกได้หลายชิ้น' : `เลือกแล้ว ${String(count)} ชิ้น`}
        </p>
        <FormNotice state={state} />
        <Button type="submit" disabled={pending || count === 0} className="max-sm:w-full">
          {pending ? 'กำลังส่ง…' : 'ให้ Claude ทำ'}
        </Button>
      </div>
    </form>
  );
}

function Idea({
  idea,
  base,
  ticked,
  onTick,
}: {
  readonly idea: ContentIdea;
  readonly base: string;
  readonly ticked: boolean;
  readonly onTick: (on: boolean) => void;
}): ReactNode {
  const { itemId } = idea;
  const ordered = itemId !== undefined;
  const words = (
    <span className="min-w-0 space-y-1.5">
      <span className="block text-lg leading-snug font-semibold break-words">{idea.title}</span>
      <span className="block break-words">“{idea.hook}”</span>
      <span className="block text-sm break-words text-muted">{idea.reason}</span>
    </span>
  );
  return (
    <li
      className={`flex flex-col rounded-2xl border bg-panel ${
        ticked && !ordered
          ? 'border-accent outline-2 -outline-offset-2 outline-accent'
          : 'border-line'
      } ${ordered ? 'opacity-70' : ''}`}
    >
      {itemId !== undefined ? (
        <div className="grow p-4">
          {words}
          <Link
            href={`${base}/${itemId}`}
            className="mt-2 inline-flex min-h-11 items-center text-ok underline"
          >
            สั่งแล้ว ดูชิ้นนี้
          </Link>
        </div>
      ) : (
        <label className="flex grow cursor-pointer gap-3 p-4">
          <input
            type="checkbox"
            name="ideaIds"
            value={idea.id}
            checked={ticked}
            onChange={(event) => {
              onTick(event.currentTarget.checked);
            }}
            aria-label={idea.title}
            className="mt-1 size-5 shrink-0"
          />
          {words}
        </label>
      )}
      <details className="border-t border-line px-4 text-sm">
        <summary className="min-h-11 cursor-pointer content-center text-muted">ดูรายละเอียด</summary>
        <p className="pb-3 break-words whitespace-pre-line">{idea.brief}</p>
        {idea.sources.length === 0 ? null : (
          <p className="flex flex-wrap gap-x-3 pb-3 text-muted">
            อ้างอิง
            {idea.sources.map((source) => (
              <a
                key={source}
                href={source}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                {host(source)}
              </a>
            ))}
          </p>
        )}
      </details>
    </li>
  );
}
