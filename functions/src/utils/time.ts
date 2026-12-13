// Timezone utilities fixed to Asia/Kolkata (+05:30)

const IST_OFFSET_MINUTES = 330; // +05:30
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;

export function nowDate(): Date {
  return new Date();
}

/**
 * Formats a Date into an ISO-8601 string with explicit +05:30 offset.
 */
export function toISTIso(date: Date | string | number): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    return toISTIso(new Date());
  }
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = ist.getUTCFullYear();
  const month = pad(ist.getUTCMonth() + 1);
  const day = pad(ist.getUTCDate());
  const hour = pad(ist.getUTCHours());
  const min = pad(ist.getUTCMinutes());
  const sec = pad(ist.getUTCSeconds());
  return `${year}-${month}-${day}T${hour}:${min}:${sec}+05:30`;
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata.
 */
export function getDateKeyIST(date: Date | string | number = new Date()): string {
  return toISTIso(date).slice(0, 10);
}

/**
 * Returns HH:MM (24h) in Asia/Kolkata.
 */
export function getTimeHMIST(date: Date | string | number = new Date()): string {
  return toISTIso(date).slice(11, 16);
}

/**
 * Adds minutes to an ISO date string or Date and returns an IST ISO string.
 */
export function addMinutesIST(isoOrDate: Date | string, minutes: number): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) {
    return toISTIso(Date.now() + minutes * 60 * 1000);
  }
  return toISTIso(new Date(d.getTime() + minutes * 60 * 1000));
}

/**
 * Builds an IST ISO timestamp from YYYY-MM-DD and HH:MM.
 */
export function fromDateAndTimeIST(dateYMD: string, timeHM: string): string {
  const safeYmd = /^\d{4}-\d{2}-\d{2}$/.test(dateYMD) ? dateYMD : getDateKeyIST();
  const safeHm = /^\d{2}:\d{2}(:\d{2})?$/.test(timeHM) ? timeHM : '18:00';
  const cleanTime = safeHm.length === 5 ? `${safeHm}:00` : safeHm;
  return `${safeYmd}T${cleanTime}+05:30`;
}

/**
 * Adds days to a YYYY-MM-DD date string in IST and returns YYYY-MM-DD.
 */
export function addDaysYmdIST(ymd: string, days: number): string {
  const safeYmd = /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : getDateKeyIST();
  const d = new Date(`${safeYmd}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) {
    return getDateKeyIST(Date.now() + days * 24 * 60 * 60 * 1000);
  }
  d.setUTCDate(d.getUTCDate() + days);
  return getDateKeyIST(d);
}

/**
 * Returns a human-readable IST date/time label for prompts and notifications.
 */
export function formatISTReadable(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}
