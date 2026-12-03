export function formatPrice(value: number | null | undefined, currency = 'INR'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';

  if (currency === 'INR') {
    return new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  }

  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatCurrencyPrice(value: number | null | undefined, currency = 'INR', unit?: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  const formatted = formatPrice(value, currency);
  if (currency === 'INR') return `₹${formatted}`;
  if (currency === 'USD') return `$${formatted}${unit ? ` ${unit}` : ''}`;
  if (currency === '%') return `${formatted}%`;
  return unit ? `${formatted} ${unit}` : formatted;
}

export function formatInr(value: number | null | undefined): string {
  return formatCurrencyPrice(value, 'INR');
}

export function formatSignedChange(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}`;
}

export function formatSignedPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function formatVolume(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  if (value >= 10_000_000) return `${(value / 10_000_000).toFixed(2)} Cr`;
  if (value >= 100_000) return `${(value / 100_000).toFixed(2)} L`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)} K`;
  return value.toLocaleString('en-IN');
}

export function formatMarketCap(value: number | null | undefined, currency = 'INR'): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return 'Not Available';
  }
  if (currency === 'INR') {
    const crores = value / 10_000_000;
    return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(crores)} Cr`;
  }
  if (value >= 1e12) return `$${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  return `$${(value / 1e6).toFixed(1)}M`;
}

export function formatTimestampIST(isoString: string | null | undefined): string {
  if (!isoString) return 'Timestamp unavailable';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Timestamp unavailable';

  return (
    new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata',
    }).format(date) + ' IST'
  );
}

export function formatShortDate(isoOrDate: string): string {
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return isoOrDate;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

/**
 * Validates external URLs before rendering in anchor href attributes,
 * rejecting javascript:, data:, or non-HTTP(S) schemes.
 */
export function safeExternalUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '#';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}
