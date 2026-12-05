import { describe, expect, it } from 'bun:test';
import {
  redactSensitiveText,
  redactSensitiveUrl,
  stripUrlQueryAndFragment,
} from '../../src/shared/privacy';

describe('redactSensitiveText', () => {
  it('redacts email addresses', () => {
    expect(redactSensitiveText('Contact jane.doe@example.co.uk today')).toBe(
      'Contact [bugpin:redacted-email] today'
    );
  });

  it('redacts JWTs before generic token matching', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    expect(redactSensitiveText(`Bearer ${jwt}`)).toBe('Bearer [bugpin:redacted-token]');
  });

  it('redacts UUIDs as identifiers', () => {
    expect(redactSensitiveText('order 7a53f8d2-1c9b-4e6a-9f0d-3b2a5c7e9d10 failed')).toBe(
      'order [bugpin:redacted-id] failed'
    );
  });

  it('redacts card numbers that pass the Luhn check and keeps others', () => {
    expect(redactSensitiveText('card 4111 1111 1111 1111 declined')).toBe(
      'card [bugpin:redacted-card] declined'
    );
    expect(redactSensitiveText('ref 1234 5678 declined')).toBe('ref 1234 5678 declined');
  });

  it('redacts formatted phone numbers', () => {
    expect(redactSensitiveText('call +44 7911 123456')).toBe('call [bugpin:redacted-phone]');
    expect(redactSensitiveText('call (555) 123-4567 now')).toBe('call [bugpin:redacted-phone] now');
    expect(redactSensitiveText('call 555-123-4567')).toBe('call [bugpin:redacted-phone]');
  });

  it('redacts a dotted phone number even where it resembles an IPv4 address', () => {
    expect(redactSensitiveText('Customer phone: +49 170.123.45.67')).toBe(
      'Customer phone: [bugpin:redacted-phone]'
    );
  });

  it('does not mistake plain digit runs for phone numbers', () => {
    expect(redactSensitiveText('order 123456789 shipped')).toBe('order 123456789 shipped');
    expect(redactSensitiveText('code 0042')).toBe('code 0042');
  });

  it('does not mistake dates or IP addresses for phone numbers', () => {
    expect(redactSensitiveText('created 2024-01-01 12:00:00 UTC')).not.toContain('[bugpin:');
    expect(redactSensitiveText('connect 127.0.0.1:8080 failed')).not.toContain('[bugpin:');
  });

  it('redacts labeled and bearer tokens', () => {
    const token = 'a'.repeat(40);
    expect(redactSensitiveText(`token=${token}`)).toBe('token=[bugpin:redacted-token]');
    expect(redactSensitiveText(`api_key: ${token}`)).toBe('api_key: [bugpin:redacted-token]');
    expect(redactSensitiveText(`Bearer ${token}`)).toBe('Bearer [bugpin:redacted-token]');
  });

  it('keeps unlabeled hashes and slugs intact', () => {
    const hash = 'a'.repeat(40);
    const slug = `release-${'candidate'.repeat(5)}`;
    expect(redactSensitiveText(`commit ${hash}`)).toBe(`commit ${hash}`);
    expect(redactSensitiveText(`route ${slug}`)).toBe(`route ${slug}`);
  });

  it('keeps normal diagnostic text untouched', () => {
    const message = 'TypeError: cannot read properties of undefined (reading "map")';
    expect(redactSensitiveText(message)).toBe(message);
  });
});

describe('redactSensitiveUrl', () => {
  it('keeps a private IPv4 host whose octets resemble a phone number', () => {
    expect(redactSensitiveUrl('http://192.168.100.200:3000/groups')).toBe(
      'http://192.168.100.200:3000/groups'
    );
  });

  it('still redacts the path, query and fragment', () => {
    expect(redactSensitiveUrl('http://192.168.100.200/users/person@example.com')).toBe(
      'http://192.168.100.200/users/[bugpin:redacted-email]'
    );
    expect(redactSensitiveUrl('https://example.com/support?phone=+49 170.123.45.67')).toBe(
      'https://example.com/support?phone=[bugpin:redacted-phone]'
    );
  });

  it('redacts the whole value when it does not parse as a URL', () => {
    expect(redactSensitiveUrl('https://example.com Customer phone: +49 170.123.45.67')).toBe(
      'https://example.com Customer phone: [bugpin:redacted-phone]'
    );
  });

  it('still redacts text that follows a kept IPv4 host', () => {
    expect(
      redactSensitiveUrl('http://192.168.100.200:3000/groups Customer phone: +49 170.123.45.67')
    ).toBe('http://192.168.100.200:3000/groups Customer phone: [bugpin:redacted-phone]');
  });

  it('only keeps the host when it is an IPv4 address written as such', () => {
    expect(redactSensitiveUrl('https://555-123-4567.example.com/')).toBe(
      'https://[bugpin:redacted-phone].example.com/'
    );
    expect(redactSensitiveUrl('http://3232261320/users/person@example.com')).toBe(
      'http://3232261320/users/[bugpin:redacted-email]'
    );
  });

  it('keeps an IPv4 host on every scheme that parses it as an address', () => {
    for (const url of [
      'ws://192.168.100.200/socket',
      'ftp://192.168.100.200/file',
      'file://192.168.100.200/share',
    ]) {
      expect(redactSensitiveUrl(url)).toBe(url);
    }
  });

  it('keeps the host when the scheme is written in upper case', () => {
    expect(redactSensitiveUrl('HTTP://192.168.100.200/groups')).toBe(
      'HTTP://192.168.100.200/groups'
    );
  });

  it('redacts dotted phone numbers in the host of other schemes', () => {
    expect(redactSensitiveUrl('myapp://555.123.45.67/help')).toBe(
      'myapp://[bugpin:redacted-phone]/help'
    );
    expect(redactSensitiveUrl('myapp://192.168.100.200/help')).toBe(
      'myapp://[bugpin:redacted-phone]/help'
    );
  });

  it('redacts a dotted host whose octets are out of range', () => {
    expect(redactSensitiveUrl('http://555.123.45.67/help')).toBe(
      'http://[bugpin:redacted-phone]/help'
    );
  });

  it('redacts relative URLs and URLs with user info as plain text', () => {
    expect(redactSensitiveUrl('/api/callback/555-123-4567')).toBe(
      '/api/callback/[bugpin:redacted-phone]'
    );
    expect(redactSensitiveUrl('https://person@example.com/inbox')).toBe(
      'https://[bugpin:redacted-email]/inbox'
    );
    expect(redactSensitiveUrl('http://user:secret@192.168.100.200/groups')).toBe(
      'http://user:secret@[bugpin:redacted-phone]/groups'
    );
  });
});

describe('stripUrlQueryAndFragment', () => {
  it('strips query strings and fragments', () => {
    expect(stripUrlQueryAndFragment('https://example.com/page?email=a@b.com#section')).toBe(
      'https://example.com/page'
    );
  });

  it('strips fragments without query strings', () => {
    expect(stripUrlQueryAndFragment('https://example.com/page#top')).toBe(
      'https://example.com/page'
    );
  });

  it('leaves plain URLs unchanged', () => {
    expect(stripUrlQueryAndFragment('https://example.com/page')).toBe('https://example.com/page');
  });
});
