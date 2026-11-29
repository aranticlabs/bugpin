import { describe, expect, it } from 'vitest';
import { securePortalUrlsPath } from '../../src/lib/securePortalUrlsPath';

describe('securePortalUrlsPath', () => {
  it.each([
    ['https://bugpin.example.com', 'http://portal.example.com'],
    ['http://localhost:7300', 'http://portal.example.com'],
    ['http://127.0.0.1:7300', 'http://portal.example.com'],
    ['http://[::1]:7300', 'http://portal.example.com'],
  ])('blames the portal address when %s is secure and %s is not', (appUrl, portalBaseUrl) => {
    expect(securePortalUrlsPath({ appUrl, portalBaseUrl })).toBe('/settings/reporter-portal');
  });

  it.each([
    ['http://bugpin.example.com', 'http://portal.example.com'],
    ['http://bugpin.example.com', ''],
    ['https://bugpin.example.com', 'https://portal.example.com'],
    ['https://bugpin.example.com', 'http://127.0.0.1:7310'],
    ['', 'http://portal.example.com'],
  ])('opens General for Application URL %j and portal address %j', (appUrl, portalBaseUrl) => {
    expect(securePortalUrlsPath({ appUrl, portalBaseUrl })).toBe('/settings/general');
  });
});
