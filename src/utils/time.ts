// Frontend timezone helpers locked to Asia/Kolkata

export function getTodayIST(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function formatTimeIST(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

export function formatDateTimeIST(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

export function formatCountdown(deadlineIso: string): { label: string; isOverdue: boolean; isUrgent: boolean } {
  const diffMs = new Date(deadlineIso).getTime() - Date.now();
  if (Number.isNaN(diffMs)) return { label: 'No date', isOverdue: false, isUrgent: false };
  if (diffMs <= 0) {
    const absHrs = Math.floor(Math.abs(diffMs) / 3600000);
    return {
      label: absHrs < 1 ? 'Just passed' : `${absHrs}h overdue`,
      isOverdue: true,
      isUrgent: true,
    };
  }
  const totalMins = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMins / 1440);
  const hours = Math.floor((totalMins % 1440) / 60);
  const mins = totalMins % 60;

  if (days >= 1) {
    return { label: `${days}d ${hours}h left`, isOverdue: false, isUrgent: days <= 1 };
  }
  if (hours >= 1) {
    return { label: `${hours}h ${mins}m left`, isOverdue: false, isUrgent: true };
  }
  return { label: `${mins}m left`, isOverdue: false, isUrgent: true };
}

/**
 * Converts an ISO string to YYYY-MM-DDTHH:MM for <input type="datetime-local"> in IST.
 */
export function toDateTimeLocalIST(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

export function fromDateTimeLocalIST(localValue: string): string {
  if (!localValue) return new Date().toISOString();
  return localValue.length === 16 ? `${localValue}:00+05:30` : `${localValue}+05:30`;
}
