'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, CHIP_CLASS, describedBy, Field, ICON, Icon, INPUT_CLASS } from '../components';
import { pinnedComment, useAim, useSpot, type PinnedNote } from '../piece-spot';
import { changeLines } from '../word-diff';

/** What the API takes as one comment. */
export const MAX_COMMENT = 2_000;

/** The client's own words for the caption, as lines for the team: `แคปชัน: แก้ "…" เป็น "…"`. */
export function captionNotes(before: string, after: string | undefined): string[] {
  return after === undefined ? [] : changeLines(before, after).map((line) => `แคปชัน: ${line}`);
}

/**
 * What to fix, one note per place: each note is pinned to the picture or the clip moment on screen
 * while it is written, and a press on the picture marks the place on it. All of them go to the
 * team as one comment (`comment`, one line a note). Given the caption, the client may also rewrite
 * it in their own words; the changes go along as lines the team reads.
 */
export function PinnedNotes({
  id,
  example,
  hint,
  error,
  caption,
}: {
  readonly id: string;
  readonly example?: string | undefined;
  readonly hint?: string | undefined;
  readonly error: string | undefined;
  /** The caption as it stands, offered for rewriting. */
  readonly caption?: string | undefined;
}): ReactNode {
  const spot = useSpot();
  const { setAiming, setPoint, pointable } = useAim();
  const [notes, setNotes] = useState<readonly PinnedNote[]>([]);
  const [text, setText] = useState('');
  const [words, setWords] = useState<string>();
  const box = useRef<HTMLTextAreaElement | null>(null);
  const rewrites = captionNotes(caption ?? '', words);
  const comment = [pinnedComment([...notes, { spot, text }]), ...rewrites]
    .filter((line) => line !== '')
    .join('\n');
  const tooLong = comment.length > MAX_COMMENT;
  useEffect(() => {
    // Once, when the box opens: the next thing to do is to type.
    box.current?.focus();
    setAiming(true);
    return () => {
      setAiming(false);
      setPoint(undefined);
    };
  }, [setAiming, setPoint]);
  const add = (): void => {
    setNotes([...notes, { spot, text: text.trim() }]);
    setText('');
    setPoint(undefined);
    box.current?.focus();
  };

  return (
    <div className="space-y-3">
      {notes.length === 0 ? null : (
        <ol aria-label="จุดที่จะให้แก้" className="space-y-2">
          {notes.map((note, position) => (
            <li
              key={`${String(position)}-${note.text}`}
              className="flex items-start gap-3 rounded-xl bg-panel px-3.5 py-2.5"
            >
              <p className="min-w-0 flex-1 break-words whitespace-pre-line">
                {note.spot === undefined ? null : <b className="mr-2 font-semibold">{note.spot}</b>}
                {note.text}
              </p>
              <button
                type="button"
                aria-label={`ลบจุดที่ ${String(position + 1)}`}
                onClick={() => {
                  setNotes(notes.filter((_, other) => other !== position));
                }}
                className={`${CHIP_CLASS} shrink-0 cursor-pointer`}
              >
                <Icon path={ICON.close} className="size-4" />
                ลบ
              </button>
            </li>
          ))}
        </ol>
      )}
      <Field id={id} label="อยากให้แก้ตรงไหน" error={error} {...(hint !== undefined && { hint })}>
        {spot === undefined ? (
          pointable ? (
            <p className="mb-2 text-sm text-muted">แตะบนภาพตรงที่อยากให้แก้ได้</p>
          ) : null
        ) : (
          <p className="mb-2 text-sm text-muted">
            จุดนี้: <b className="font-semibold text-ink">{spot}</b> ·{' '}
            {pointable ? 'แตะตรงอื่นบนภาพเพื่อย้ายจุดได้' : 'เลื่อนไปภาพอื่นหรือหยุดคลิปตรงที่อยากแก้ได้'}
          </p>
        )}
        <textarea
          ref={box}
          id={id}
          rows={3}
          maxLength={2_000}
          placeholder={example}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          className={INPUT_CLASS}
          {...describedBy(id, error)}
        />
      </Field>
      {spot === undefined ? null : (
        <Button variant="secondary" disabled={text.trim() === ''} onClick={add}>
          <Icon path={ICON.add} />
          เพิ่มอีกจุด
        </Button>
      )}
      {caption === undefined || caption === '' ? null : words === undefined ? (
        <Button
          variant="secondary"
          onClick={() => {
            setWords(caption);
          }}
        >
          <Icon path={ICON.edit} />
          แก้คำในแคปชันเอง
        </Button>
      ) : (
        <Field
          id={`${id}-caption`}
          label="แคปชันที่อยากได้"
          error={undefined}
          hint="แก้ตรงนี้ได้เลย ทีมจะเห็นเฉพาะคำที่เปลี่ยน"
        >
          <textarea
            id={`${id}-caption`}
            rows={6}
            value={words}
            onChange={(event) => {
              setWords(event.target.value);
            }}
            className={INPUT_CLASS}
          />
          {rewrites.length === 0 ? null : (
            <ul aria-label="คำที่เปลี่ยน" className="mt-2 space-y-1 text-sm">
              {rewrites.map((line) => (
                <li key={line} className="rounded-lg bg-panel px-3 py-1.5">
                  {line.replace(/^แคปชัน: /, '')}
                </li>
              ))}
            </ul>
          )}
          <Button
            variant="secondary"
            className="mt-2"
            onClick={() => {
              setWords(undefined);
            }}
          >
            <Icon path={ICON.undo} />
            ใช้แคปชันเดิม
          </Button>
        </Field>
      )}
      {tooLong ? (
        <p role="alert" className="text-bad">
          ยาวเกินไป ({comment.length}/{MAX_COMMENT} ตัวอักษร) ลองบอกเฉพาะจุดสำคัญ
        </p>
      ) : null}
      <input type="hidden" name="comment" value={comment} />
    </div>
  );
}
