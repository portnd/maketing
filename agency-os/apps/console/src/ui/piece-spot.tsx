'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * Where the reader is looking on a piece's page: which picture of a set, or which moment of a clip,
 * in the reader's words ("ภาพฟีดที่ 3", "คลิป ตอน 0:05"). The viewer says it; the box that asks
 * for a fix pins each note to it, so "change this" always says which "this".
 */
interface SpotState {
  readonly spot: string | undefined;
  readonly setSpot: (spot: string | undefined) => void;
  /** A note is being written: a press on the picture marks the place it is about. */
  readonly aiming: boolean;
  readonly setAiming: (aiming: boolean) => void;
  readonly point: Point | undefined;
  readonly setPoint: (point: Point | undefined) => void;
  /** The file on screen can take a mark (a picture, or a clip on its tall screen). */
  readonly pointable: boolean;
  readonly setPointable: (pointable: boolean) => void;
}

/** A place on one file, as fractions of its width and height from the top left. */
export interface Point {
  readonly fileId: string;
  readonly x: number;
  readonly y: number;
}

const SpotContext = createContext<SpotState | undefined>(undefined);

export function PieceSpot({ children }: { readonly children: ReactNode }): ReactNode {
  const [spot, setSpot] = useState<string>();
  const [aiming, setAiming] = useState(false);
  const [point, setPoint] = useState<Point>();
  const [pointable, setPointable] = useState(false);
  const value = useMemo(
    () => ({ spot, setSpot, aiming, setAiming, point, setPoint, pointable, setPointable }),
    [spot, aiming, point, pointable],
  );
  return <SpotContext value={value}>{children}</SpotContext>;
}

/** What is on screen now; undefined outside a piece's page or when there is nothing to point at. */
export function useSpot(): string | undefined {
  return useContext(SpotContext)?.spot;
}

const ignore = (): void => undefined;

/** How the viewer says where the reader is; does nothing outside a piece's page. */
export function useSetSpot(): (spot: string | undefined) => void {
  return useContext(SpotContext)?.setSpot ?? ignore;
}

/** Aiming and the marked place, for the viewer and the note; inert outside a piece's page. */
export function useAim(): Omit<SpotState, 'spot' | 'setSpot'> {
  const state = useContext(SpotContext);
  return {
    aiming: state?.aiming ?? false,
    setAiming: state?.setAiming ?? ignore,
    point: state?.point,
    setPoint: state?.setPoint ?? ignore,
    pointable: state?.pointable ?? false,
    setPointable: state?.setPointable ?? ignore,
  };
}

const ROWS = ['บน', 'กลาง', 'ล่าง'] as const;
const COLUMNS = ['ซ้าย', 'กลาง', 'ขวา'] as const;

/** A place on a picture in words, by thirds: "มุมบนซ้าย", "ด้านล่าง", "ตรงกลาง". */
export function placeWords(x: number, y: number): string {
  const third = (value: number) => Math.min(2, Math.max(0, Math.floor(value * 3)));
  const row = ROWS[third(y)] ?? 'กลาง';
  const column = COLUMNS[third(x)] ?? 'กลาง';
  if (row === 'กลาง' && column === 'กลาง') return 'ตรงกลาง';
  if (row === 'กลาง') return `ด้าน${column}`;
  if (column === 'กลาง') return `ด้าน${row}`;
  return `มุม${row}${column}`;
}

/** The place a note is about: the file or moment, then where on it, when a place was marked. */
export function withPlace(spot: string | undefined, place: string | undefined): string | undefined {
  if (place === undefined) return spot;
  return spot === undefined ? `ภาพ ${place}` : `${spot} ${place}`;
}

/** A moment of a clip, as a player shows it: 0:05, 1:20. */
export function clipMoment(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
}

/** Where the reader is, for a file of a set: none for a lone picture, the moment for a clip. */
export function spotOf(
  name: string,
  file: { readonly kind: string },
  count: number,
  seconds: number | undefined,
): string | undefined {
  if (file.kind === 'video') {
    const at = seconds === undefined ? '' : ` ตอน ${clipMoment(seconds)}`;
    return `${count > 1 ? name : 'คลิป'}${at}`;
  }
  return count > 1 ? name : undefined;
}

export interface PinnedNote {
  readonly spot: string | undefined;
  readonly text: string;
}

/** The notes as one comment for the team: one line per note, each led by the place it is about. */
export function pinnedComment(notes: readonly PinnedNote[]): string {
  return notes
    .map(({ spot, text }) => ({ spot, text: text.trim() }))
    .filter(({ text }) => text !== '')
    .map(({ spot, text }) => (spot === undefined ? text : `${spot}: ${text}`))
    .join('\n');
}
