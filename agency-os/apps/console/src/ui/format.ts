/** The agency works in Thai time; the server's own time zone must not change what users see. */
const DATE_TIME = new Intl.DateTimeFormat('th-TH', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Bangkok',
});

const NUMBER = new Intl.NumberFormat('th-TH');

/** An ISO timestamp from the API as Thai date and time; unparseable input is shown as "-". */
export function formatDateTime(iso: string | undefined): string {
  if (iso === undefined) return '-';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '-' : DATE_TIME.format(date);
}

export function formatNumber(value: number): string {
  return NUMBER.format(value);
}

/** A price in minor units (satang, cents) as e.g. "1,500.00 THB / ครั้ง". */
export function formatPrice(price: {
  readonly amountMinor: number;
  readonly currency: string;
  readonly unit: string;
}): string {
  const amount = new Intl.NumberFormat('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price.amountMinor / 100);
  return `${amount} ${price.currency} / ${price.unit}`;
}

/** Similarity score (0–1) as a percentage, for search results. */
export function formatScore(score: number): string {
  const clamped = Math.min(1, Math.max(0, score));
  return `${String(Math.round(clamped * 100))}%`;
}
