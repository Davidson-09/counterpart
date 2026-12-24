export type DateInput = string | number | Date;
/** Options are Intl.DateTimeFormat options, plus `locale` for a web page that hard-codes one (e.g. "en-GB"). */
/** Dates and times, formatted by the app (the device's locale and zone on a phone). Screens carry no calendar code of their own. */
export interface Intl_ {
  /** Like Date.toLocaleString: date and time unless the options say otherwise. */
  dateTime(value: DateInput, options?: Record<string, unknown>): string;
  /** Like Date.toLocaleDateString. */
  date(value: DateInput, options?: Record<string, unknown>): string;
}


/** Dates and times as the app formats them: in the app's zone and locale, a per-call `locale` naming one the web page hard-codes. */
export function createIntl(opts: { locale?: string; timeZone?: string }): Intl_ {
  const zone = opts.timeZone ? { timeZone: opts.timeZone } : {};
  const split = (o?: Record<string, unknown>) => { const { locale, ...rest } = o ?? {}; return { loc: (locale as string | undefined) ?? opts.locale ?? "en-US", rest }; };
  return {
    dateTime: (v, o) => { const { loc, rest } = split(o); return new Date(v).toLocaleString(loc, { ...zone, ...rest }); },
    // A bare "2026-06-10" is a calendar date, not an instant: it is read as that day in UTC and shown in UTC.
    date: (v, o) => { const { loc, rest } = split(o); return new Date(v).toLocaleDateString(loc, { ...zone, ...(typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? { timeZone: "UTC" } : {}), ...rest }); },
  };
}
