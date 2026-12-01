export function safeDate(ts?: string | null): Date | null {
  if (!ts) return null;
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function safeIsoDateTime(ts?: string | null, length = 19): string {
  const d = safeDate(ts);
  if (!d) return ts?.trim() ? ts.slice(0, length) : '—';
  return d.toISOString().replace('T', ' ').slice(0, length);
}

export function safeIsoDate(ts?: string | null): string {
  const d = safeDate(ts);
  if (!d) return '—';
  return d.toISOString().slice(0, 10);
}

export function safeTimeEnGb(
  ts?: string | null,
  options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', second: '2-digit' }
): string {
  const d = safeDate(ts);
  if (!d) return '—';
  return d.toLocaleTimeString('en-GB', options);
}

export function safeDateTimeEnGb(
  ts?: string | null,
  options: Intl.DateTimeFormatOptions = { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }
): string {
  const d = safeDate(ts);
  if (!d) return '—';
  return d.toLocaleString('en-GB', options);
}
