'use client';

import { useEffect, type ReactNode } from 'react';
import { readRoom, type Light } from './room';

/** Lights the page's backdrop with the colour of one piece of work, until the page is left. */
export function useRoom(light: Light | undefined): void {
  const src = light?.src;
  const kind = light?.kind;
  useEffect(() => {
    const { style } = document.documentElement;
    let here = true;
    if (src !== undefined && kind !== undefined) {
      void readRoom({ src, kind }).then((colour) => {
        if (!here) return;
        if (colour === undefined) style.removeProperty('--room');
        else style.setProperty('--room', colour);
      });
    }
    return () => {
      here = false;
    };
  }, [src, kind]);
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty('--room');
    },
    [],
  );
}

/** {@link useRoom} for pages rendered on the server. */
export function RoomLight({ light }: { readonly light: Light | undefined }): ReactNode {
  useRoom(light);
  return null;
}
