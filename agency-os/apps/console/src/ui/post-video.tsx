'use client';

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';

/** `0:09` from seconds. */
export const clock = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
};

/**
 * A clip on the tall screen, played as the app plays it: press the picture to play or stop, drag
 * the line along the bottom to a moment. It starts stopped and with sound, so the client hears
 * the music they are asked about. Every move of the clip is reported, so a fix can point at it.
 */
export function PostVideo({
  src,
  label,
  width,
  height,
  onMoment,
}: {
  readonly src: string;
  readonly label: string;
  readonly width?: number;
  readonly height?: number;
  readonly onMoment: (video: HTMLVideoElement) => void;
}): ReactNode {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [muted, setMuted] = useState(false);

  function toggle(): void {
    const clip = video.current;
    if (clip === null) return;
    if (clip.paused) void clip.play();
    else clip.pause();
  }

  return (
    <>
      <video
        ref={video}
        src={src}
        width={width}
        height={height}
        playsInline
        loop
        preload="metadata"
        muted={muted}
        aria-label={label}
        className="absolute inset-0 h-full w-full object-cover"
        onPlay={() => {
          setPlaying(true);
        }}
        onPause={() => {
          setPlaying(false);
        }}
        onLoadedMetadata={(event) => {
          setLength(event.currentTarget.duration);
        }}
        onTimeUpdate={(event) => {
          setAt(event.currentTarget.currentTime);
          onMoment(event.currentTarget);
        }}
        onSeeked={(event) => {
          onMoment(event.currentTarget);
        }}
      />
      <button
        type="button"
        aria-label={playing ? 'หยุดคลิป' : 'เล่นคลิป'}
        onClick={toggle}
        className="absolute inset-0 z-10 grid cursor-pointer place-items-center"
      >
        {playing ? null : (
          <span className="grid size-16 place-items-center rounded-full bg-app/45 backdrop-blur-sm">
            <svg viewBox="0 0 24 24" aria-hidden="true" className="ml-1 size-8 fill-app-ink">
              <path d="M7 4.5v15l12-7.5z" />
            </svg>
          </span>
        )}
      </button>
      <button
        type="button"
        aria-label={muted ? 'เปิดเสียง' : 'ปิดเสียง'}
        aria-pressed={muted}
        onClick={() => {
          setMuted(!muted);
        }}
        className="absolute top-3 right-3 z-30 grid size-10 cursor-pointer place-items-center rounded-full bg-app/45 text-app-ink"
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
        >
          <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
          <path
            d={
              muted ? 'M16 9.5l5 5M21 9.5l-5 5' : 'M16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11'
            }
          />
        </svg>
      </button>
      <label className="absolute inset-x-0 bottom-0 z-30 flex items-center gap-2 px-3 pb-1.5 text-[11px] text-app-ink/80 tabular-nums">
        <span className="sr-only">ตำแหน่งในคลิป</span>
        <input
          type="range"
          min={0}
          max={length > 0 ? length : 1}
          step={0.1}
          value={Math.min(at, length > 0 ? length : 1)}
          aria-valuetext={`${clock(at)} จาก ${clock(length)}`}
          onChange={(event) => {
            const clip = video.current;
            const seconds = Number(event.currentTarget.value);
            if (clip !== null) clip.currentTime = seconds;
            setAt(seconds);
          }}
          style={{ '--done': `${String(length > 0 ? (at / length) * 100 : 0)}%` } as CSSProperties}
          className="post-seek h-5 flex-1 cursor-pointer"
        />
        <span aria-hidden="true">{clock(length - at)}</span>
      </label>
    </>
  );
}
