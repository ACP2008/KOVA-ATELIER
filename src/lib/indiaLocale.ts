import { OrderStatus, PaymentMethod, PaymentStatus, ShippingAddress, SiteSettings } from '../types';

export const INDIA_STATES_AND_UTS: readonly string[] = [
  'Andaman and Nicobar Islands',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
] as const;

export const INDIA_SHIPPING_PROVIDERS: readonly string[] = [
  'Shiprocket',
  'Delhivery',
  'Blue Dart',
  'DTDC',
  'India Post',
  'Custom / Self-Fulfillment',
] as const;

export const INDIA_LOCALE = 'en-IN';
export const INDIA_TIMEZONE = 'Asia/Kolkata';
export const INDIA_CURRENCY = 'INR';

const inrWholeFormatter = new Intl.NumberFormat(INDIA_LOCALE, {
  style: 'currency',
  currency: INDIA_CURRENCY,
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const inrDecimalFormatter = new Intl.NumberFormat(INDIA_LOCALE, {
  style: 'currency',
  currency: INDIA_CURRENCY,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const indianNumberFormatter = new Intl.NumberFormat(INDIA_LOCALE);

const indiaDateFormatter = new Intl.DateTimeFormat(INDIA_LOCALE, {
  timeZone: INDIA_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const indiaDateTimeFormatter = new Intl.DateTimeFormat(INDIA_LOCALE, {
  timeZone: INDIA_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const indiaShortDayFormatter = new Intl.DateTimeFormat(INDIA_LOCALE, {
  timeZone: INDIA_TIMEZONE,
  day: '2-digit',
  month: 'short',
});

export function formatINR(amount: number, options?: { decimals?: boolean }): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return options?.decimals ? inrDecimalFormatter.format(safe) : inrWholeFormatter.format(Math.round(safe));
}

export function formatIndiaNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return indianNumberFormatter.format(safe);
}

export function formatIndiaDate(input: string | number | Date | undefined | null): string {
  if (!input) return '—';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  return indiaDateFormatter.format(d);
}

export function formatIndiaDateTime(input: string | number | Date | undefined | null): string {
  if (!input) return '—';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  return `${indiaDateTimeFormatter.format(d)} IST`;
}

export function formatIndiaShortDay(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';
  return indiaShortDayFormatter.format(date);
}

export function getIndiaIsoDateKey(input: string | number | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: INDIA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const year = parts.find((p) => p.type === 'year')?.value || '0000';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

export function getEstimatedDeliveryRange(estimatedDaysLabel?: string): string {
  const matches = (estimatedDaysLabel || '').match(/\d+/g);
  const minDays = matches && matches[0] ? Math.max(1, Math.min(30, Number(matches[0]))) : 3;
  const maxDays =
    matches && matches[1]
      ? Math.max(minDays, Math.min(45, Number(matches[1])))
      : Math.max(minDays + 2, 5);

  const now = new Date();
  const start = new Date(now.getTime() + minDays * 24 * 60 * 60 * 1000);
  const end = new Date(now.getTime() + maxDays * 24 * 60 * 60 * 1000);
  return `${formatIndiaDate(start)} – ${formatIndiaDate(end)}`;
}

export function normalizeIndianMobile(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function isValidIndianMobile(raw: string): boolean {
  return /^[6-9]\d{9}$/.test(normalizeIndianMobile(raw));
}

export function formatIndianMobile(raw: string): string {
  const cleaned = normalizeIndianMobile(raw);
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `+91 ${cleaned.slice(0, 5)} ${cleaned.slice(5)}`;
  }
  return (raw || '').trim();
}

export function formatIndianWhatsAppDigits(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits;
  }
  return digits;
}

export function isValidIndianPinCode(raw: string): boolean {
  return /^[1-9]\d{5}$/.test((raw || '').trim());
}

export function formatIndianAddressLines(addr: ShippingAddress): string[] {
  const lines: string[] = [];
  const line1Parts = [addr.houseNumber?.trim(), addr.streetArea?.trim()].filter(Boolean);
  if (line1Parts.length > 0) {
    lines.push(line1Parts.join(', '));
  } else if (addr.address?.trim()) {
    lines.push(addr.address.trim());
  }

  if (addr.landmark?.trim()) {
    lines.push(`Landmark: ${addr.landmark.trim()}`);
  }

  const pin = (addr.pinCode || addr.postalCode || '').trim();
  const cityState = [addr.city?.trim(), addr.state?.trim()].filter(Boolean).join(', ');
  if (cityState || pin) {
    lines.push([cityState, pin ? `PIN: ${pin}` : ''].filter(Boolean).join(' — '));
  }
  lines.push('India');
  return lines;
}

export function getPaymentMethodLabel(method: PaymentMethod): string {
  if (method === 'COD' || method === 'cod') {
    return 'Cash on Delivery';
  }
  return 'Prepaid (Legacy)';
}

export function getPaymentMethodShortLabel(method: PaymentMethod): string {
  if (method === 'COD' || method === 'cod') {
    return 'COD';
  }
  return 'Legacy';
}

export function normalizePaymentStatus(status: PaymentStatus): 'Pending' | 'Paid' | 'Failed' {
  if (status === 'Paid' || status === 'verified') return 'Paid';
  if (status === 'Failed' || status === 'refunded') return 'Failed';
  return 'Pending';
}

export function normalizeOrderStatusForTracking(status: OrderStatus): OrderStatus {
  return status === 'Pending' ? 'Placed' : status;
}

export interface PinCodeCheckResult {
  checked: boolean;
  serviceable: boolean;
  pinCode: string;
  source: 'provider_api' | 'store_policy' | 'pin_list';
  providerName?: string;
  estimatedDays?: string;
  codAvailable?: boolean;
  message: string;
}

export function evaluateStorePinCodePolicy(
  pinCode: string,
  siteSettings: SiteSettings
): PinCodeCheckResult {
  const cleanPin = pinCode.trim();
  if (!isValidIndianPinCode(cleanPin)) {
    return {
      checked: true,
      serviceable: false,
      pinCode: cleanPin,
      source: 'store_policy',
      message: 'Enter a valid 6-digit Indian PIN code (starting with digits 1–9).',
    };
  }

  if (siteSettings.deliveryAvailable === false) {
    return {
      checked: true,
      serviceable: false,
      pinCode: cleanPin,
      source: 'store_policy',
      message: 'Deliveries are temporarily paused by the store.',
    };
  }

  const mode = siteSettings.serviceabilityMode || 'all_india';
  const estDays = siteSettings.estimatedDeliveryDays || '3–5 business days';
  const provider = siteSettings.shippingProvider || 'Shiprocket';

  if (mode === 'pin_list') {
    const allowedTokens = (siteSettings.serviceablePinCodes || '')
      .split(/[\s,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (allowedTokens.length === 0) {
      return {
        checked: true,
        serviceable: false,
        pinCode: cleanPin,
        source: 'pin_list',
        message: 'No serviceable PIN codes are currently configured by the store.',
      };
    }

    const matched = allowedTokens.some((token) =>
      token.length === 6 ? token === cleanPin : cleanPin.startsWith(token)
    );

    if (!matched) {
      return {
        checked: true,
        serviceable: false,
        pinCode: cleanPin,
        source: 'pin_list',
        message: `Delivery is currently unavailable for PIN code ${cleanPin}.`,
      };
    }

    return {
      checked: true,
      serviceable: true,
      pinCode: cleanPin,
      source: 'pin_list',
      providerName: provider,
      estimatedDays: estDays,
      codAvailable: true,
      message: `Delivery available to ${cleanPin} via ${provider} (${estDays}).`,
    };
  }

  if (mode === 'provider_api') {
    return {
      checked: true,
      serviceable: false,
      pinCode: cleanPin,
      source: 'provider_api',
      message:
        'Live shipping provider verification is required, but courier API credentials are not yet configured on the server.',
    };
  }

  return {
    checked: true,
    serviceable: true,
    pinCode: cleanPin,
    source: 'store_policy',
    providerName: provider,
    estimatedDays: estDays,
    codAvailable: true,
    message: `Delivery available to PIN ${cleanPin} across India (${estDays}).`,
  };
}
