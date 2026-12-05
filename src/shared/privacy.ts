const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const CARD_PATTERN = /\b(?:\d[ -]*?){13,19}\b/g;
// Requires a leading "+" or an internal separator so plain digit runs
// (IDs, timestamps, order numbers) are not mistaken for phone numbers.
const PHONE_PATTERN = /(?:\+\d[\d\s().-]{7,}\d|\(?\d{1,4}[)\s.-]+\d{3}[\d\s().-]{3,}\d)/g;
const BEARER_TOKEN_PATTERN = /\b(Bearer\s+)([A-Za-z0-9_-]{32,}={0,2})\b/gi;
const LABELED_TOKEN_PATTERN =
  /\b((?:access[_-]?token|authorization|api[_-]?key|password|secret|session(?:[_-]?(?:id|token))?|token)\s*[:=]\s*)([A-Za-z0-9_-]{32,}={0,2})\b/gi;

function passesLuhnCheck(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;

  let sum = 0;
  let doubleDigit = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (doubleDigit) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleDigit = !doubleDigit;
  }

  return sum % 10 === 0;
}

export function redactSensitiveText(value: string): string {
  return value
    .replace(EMAIL_PATTERN, '[bugpin:redacted-email]')
    .replace(JWT_PATTERN, '[bugpin:redacted-token]')
    .replace(UUID_PATTERN, '[bugpin:redacted-id]')
    .replace(CARD_PATTERN, (match) => (passesLuhnCheck(match) ? '[bugpin:redacted-card]' : match))
    .replace(PHONE_PATTERN, '[bugpin:redacted-phone]')
    .replace(BEARER_TOKEN_PATTERN, '$1[bugpin:redacted-token]')
    .replace(LABELED_TOKEN_PATTERN, '$1[bugpin:redacted-token]');
}

const IPV4_OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4_HOSTNAME_PATTERN = new RegExp(`^${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}$`);
// The special schemes of the URL standard, the only ones whose host is parsed as
// IPv4. Other schemes keep the host as opaque text, so a dotted phone number
// there must not be mistaken for an address.
const IPV4_HOST_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:', 'file:']);

/**
 * Redact a captured URL field. Dotted-quad hosts such as 192.168.100.200 would
 * otherwise be taken for phone numbers and lose the report its page URL, so when
 * the value parses as an http(s), ws(s), ftp or file URL whose hostname is an
 * IPv4 address, its scheme and host are kept and only the rest goes through the
 * usual redaction. Anything else (relative URLs, domain hosts, other schemes, user
 * info, values that do not parse, or a host the parser had to normalize) is
 * redacted as plain text.
 */
export function redactSensitiveUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return redactSensitiveText(value);
  }

  if (
    !IPV4_HOST_PROTOCOLS.has(url.protocol) ||
    url.username ||
    url.password ||
    !IPV4_HOSTNAME_PATTERN.test(url.hostname)
  ) {
    return redactSensitiveText(value);
  }

  // Keep the host only if it appears verbatim in the input, so normalized forms
  // (e.g. http://3232261320/) never let unredacted text past this point. The
  // scheme is compared case-insensitively; it is the only part the parser
  // lowercases here, and the input's own spelling is kept.
  const origin = `${url.protocol}//${url.host}`;
  const prefix = value.slice(0, origin.length);
  if (prefix.toLowerCase() !== origin) return redactSensitiveText(value);
  return prefix + redactSensitiveText(value.slice(origin.length));
}

export function stripUrlQueryAndFragment(value: string): string {
  const queryIndex = value.indexOf('?');
  const fragmentIndex = value.indexOf('#');
  const candidates = [queryIndex, fragmentIndex].filter((index) => index >= 0);
  const boundary = candidates.length > 0 ? Math.min(...candidates) : value.length;
  return value.slice(0, boundary);
}
