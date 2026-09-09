// The backend stores every timestamp as Unix epoch *seconds* (Trust has no
// date type), while JavaScript Dates work in milliseconds. Every conversion
// between the two lives here so the factor of 1000 never leaks into a
// component.

const DATE = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const DATE_TIME = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const LONG_DATE = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

const EURO = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
});

export const nowEpoch = () => Math.floor(Date.now() / 1000);

export const DAY = 86_400;

/** Epoch seconds → "09/09/2026". Renders an empty slot for the 0 sentinel. */
export const formatDate = (epoch: number) =>
  epoch > 0 ? DATE.format(new Date(epoch * 1000)) : "—";

export const formatDateTime = (epoch: number) =>
  epoch > 0 ? DATE_TIME.format(new Date(epoch * 1000)) : "—";

export const formatLongDate = (epoch: number) =>
  epoch > 0 ? LONG_DATE.format(new Date(epoch * 1000)) : "—";

export const formatEuro = (amount: number) => EURO.format(amount);

/** "il y a 3 jours" / "dans 2 jours" / "aujourd'hui". */
export function formatRelativeDays(epoch: number, from = nowEpoch()) {
  if (epoch <= 0) return "—";
  const days = Math.round((startOfDay(epoch) - startOfDay(from)) / DAY);
  if (days === 0) return "aujourd'hui";
  if (days === 1) return "demain";
  if (days === -1) return "hier";
  return days > 0 ? `dans ${days} jours` : `il y a ${-days} jours`;
}

export function startOfDay(epoch: number) {
  const d = new Date(epoch * 1000);
  d.setHours(0, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

export const daysBetween = (a: number, b: number) =>
  Math.round((startOfDay(b) - startOfDay(a)) / DAY);

/** Epoch → "2026-09-09", the value an <input type="date"> expects. */
export function toDateInput(epoch: number) {
  if (epoch <= 0) return "";
  const d = new Date(epoch * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "2026-09-09" → epoch seconds at local midday, so a timezone shift can
 * never move the stored date onto the previous or next day. */
export function fromDateInput(value: string) {
  if (!value) return 0;
  const [y, m, d] = value.split("-").map(Number);
  return Math.floor(new Date(y, m - 1, d, 12, 0, 0).getTime() / 1000);
}

export const initials = (...parts: string[]) =>
  parts
    .filter(Boolean)
    .map((p) => p.trim()[0]?.toUpperCase() ?? "")
    .join("")
    .slice(0, 2) || "?";
