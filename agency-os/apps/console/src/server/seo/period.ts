/** The report periods people can pick: four, eight and about thirteen weeks. */
export const REPORT_PERIODS = [28, 56, 90] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];
export const DEFAULT_PERIOD: ReportPeriod = 28;

/** `?days=` from the URL; anything that is not an offered period falls back to the default. */
export function parseReportPeriod(value: string | readonly string[] | undefined): ReportPeriod {
  const raw = typeof value === 'string' || value === undefined ? value : value[0];
  return REPORT_PERIODS.find((period) => String(period) === raw) ?? DEFAULT_PERIOD;
}
