const THAI = /[฀-๿]/gu;
const LATIN = /[A-Za-z]/gu;

/**
 * Share of Thai among Thai and Latin letters, in [0, 1]. Brand names, prices and English
 * loanwords are normal in Thai copy, so a Thai text scores well above 0.5, not 1.
 */
export function thaiShare(text: string): number {
  const thai = text.match(THAI)?.length ?? 0;
  const latin = text.match(LATIN)?.length ?? 0;
  return thai + latin === 0 ? 0 : thai / (thai + latin);
}

export const isThai = (text: string): boolean => thaiShare(text) >= 0.5;
