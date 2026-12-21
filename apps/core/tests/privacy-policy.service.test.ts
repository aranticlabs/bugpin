import { describe, expect, it } from 'bun:test';
import { DEFAULT_DIAGNOSTIC_SETTINGS as diagnostics } from '@shared/types';
import { privacyPolicyService } from '../src/services/privacy-policy.service';
import { pageMarkGroup } from './fixtures/page-marks';
import type {
  PrivacySettings,
  ReportMetadata,
  SubmittedReportAnnotations,
} from '../../../packages/shared/src/types';

const standardPrivacy: PrivacySettings = { euPrivacyMode: false };
const euPrivacy: PrivacySettings = { euPrivacyMode: true };

const metadata: ReportMetadata = {
  url: 'https://example.com',
  timestamp: '2026-08-21T12:00:00.000Z',
  consoleErrors: [{ type: 'error', message: 'Boom', timestamp: '2026-08-21T12:00:00.000Z' }],
  networkErrors: [
    {
      url: 'https://example.com/api',
      method: 'GET',
      status: 500,
      statusText: 'Error',
      timestamp: '2026-08-21T12:00:00.000Z',
    },
  ],
  userActivity: [{ type: 'button', text: 'Save', timestamp: '2026-08-21T12:00:00.000Z' }],
  storageKeys: { cookies: ['session'], localStorage: ['theme'], sessionStorage: [] },
};

describe('privacyPolicyService', () => {
  it.each([standardPrivacy, euPrivacy])(
    'sanitizes Live annotation fields with policy %j',
    (privacy) => {
      const first = pageMarkGroup('first.png');
      const second = pageMarkGroup('second.png');
      const address = 'https://example.com/customers/person@example.com';
      const redacted = '[bugpin:redacted-email]';
      const sensitiveElement = {
        selector: '[data-test="person@example.com"]',
        shadowHostSelectors: ['[data-host="person@example.com"]', '#shop'],
        tag: 'button',
        text: 'Call 4111 1111 1111 1111',
        testAttribute: { name: 'data-test', value: 'person@example.com' },
      };
      first.page.url = `${address}?tab=settings#profile`;
      first.marks[0]!.element = sensitiveElement;
      second.page.url = `${address}#help`;
      delete second.marks[0]!.element;
      const annotations: SubmittedReportAnnotations = {
        version: 1,
        pageMarks: [first, second],
        canvasAnnotations: [{ objects: [{ type: 'path' }] }],
      };
      const original = structuredClone(annotations);

      const result = privacyPolicyService.sanitizeAnnotations(annotations, privacy);

      expect(result.pageMarks?.map((group) => group.page?.url)).toEqual([
        `https://example.com/customers/${redacted}${privacy.euPrivacyMode ? '' : '?tab=settings#profile'}`,
        `https://example.com/customers/${redacted}${privacy.euPrivacyMode ? '' : '#help'}`,
      ]);
      expect(result.pageMarks?.[0]?.marks[0]?.element).toEqual({
        selector: `[data-test="${redacted}"]`,
        shadowHostSelectors: [`[data-host="${redacted}"]`, '#shop'],
        tag: 'button',
        text: 'Call [bugpin:redacted-card]',
        testAttribute: { name: 'data-test', value: redacted },
      });
      expect(result.pageMarks?.[0]?.marks[0]?.note).toBe(first.marks[0]?.note);
      expect(result.pageMarks?.[1]?.marks[0]).toEqual(second.marks[0]);
      expect(result.canvasAnnotations).toEqual(annotations.canvasAnnotations);
      expect(annotations).toEqual(original);
    }
  );

  it('enables activity only for an eligible Reports form when privacy permits it', () => {
    const policy = privacyPolicyService.resolveDiagnosticPolicy;
    expect(policy(standardPrivacy, diagnostics).userActivityCapture).toBe('automatic');
    expect(policy(euPrivacy, diagnostics).userActivityCapture).toBe('disabled');
    expect(policy(undefined, { ...diagnostics, activityCapture: false }).userActivityCapture).toBe(
      'disabled'
    );
    expect(policy(undefined, undefined)).toEqual({
      consoleCapture: false,
      networkCapture: false,
      storageKeysCapture: false,
      userActivityCapture: 'disabled',
    });
  });

  it('removes activity in EU Privacy Mode', () => {
    const filtered = privacyPolicyService.applySubmissionPolicy(metadata, euPrivacy, diagnostics);

    expect(filtered.userActivity).toBeUndefined();
  });

  it('strips URL query strings and fragments in EU Privacy Mode', () => {
    const filtered = privacyPolicyService.applySubmissionPolicy(
      {
        ...metadata,
        url: 'https://example.com/app?session=abc123#inbox',
        referrer: 'https://example.com/landing?utm_campaign=x',
        consoleErrors: [
          {
            type: 'error',
            message: 'Boom',
            source: 'https://cdn.example.com/app.js?session=abc123#frame',
            timestamp: new Date().toISOString(),
          },
        ],
        networkErrors: [
          {
            url: 'https://api.example.com/orders?customer=42',
            method: 'GET',
            status: 500,
            statusText: 'Error',
            timestamp: new Date().toISOString(),
          },
        ],
      },
      euPrivacy,
      diagnostics
    );

    expect(filtered.url).toBe('https://example.com/app');
    expect(filtered.referrer).toBe('https://example.com/landing');
    expect(filtered.consoleErrors?.[0]?.source).toBe('https://cdn.example.com/app.js');
    expect(filtered.networkErrors?.[0]?.url).toBe('https://api.example.com/orders');
  });

  it('keeps full URLs in standard mode', () => {
    const filtered = privacyPolicyService.applySubmissionPolicy(
      { ...metadata, url: 'https://example.com/app?session=abc123' },
      standardPrivacy,
      diagnostics
    );

    expect(filtered.url).toBe('https://example.com/app?session=abc123');
  });

  it('redacts sensitive text defensively in standard mode', () => {
    const filtered = privacyPolicyService.applySubmissionPolicy(
      {
        ...metadata,
        consoleErrors: [
          {
            type: 'error',
            message: 'Contact person@example.com with card 4111 1111 1111 1111',
            timestamp: new Date().toISOString(),
          },
        ],
        userActivity: [
          {
            type: 'link',
            text: 'Open person@example.com',
            url: 'https://example.com/account?email=person@example.com#profile',
            timestamp: new Date().toISOString(),
          },
        ],
      },
      standardPrivacy,
      diagnostics
    );

    expect(filtered.consoleErrors?.[0]?.message).toContain('[bugpin:redacted-email]');
    expect(filtered.consoleErrors?.[0]?.message).toContain('[bugpin:redacted-card]');
    expect(filtered.userActivity?.[0]?.text).toContain('[bugpin:redacted-email]');
    expect(filtered.userActivity?.[0]?.url).toContain('[bugpin:redacted-email]');
  });

  it('keeps automatic activity and enforces diagnostic category restrictions', () => {
    const filtered = privacyPolicyService.applySubmissionPolicy(metadata, standardPrivacy, {
      ...diagnostics,
      consoleCapture: false,
      networkCapture: false,
      storageKeysCapture: false,
    });

    expect(filtered.userActivity).toEqual(metadata.userActivity);
    expect(filtered.consoleErrors).toBeUndefined();
    expect(filtered.networkErrors).toBeUndefined();
    expect(filtered.storageKeys).toBeUndefined();
  });

  it('applies Reports diagnostics to submitted metadata', () => {
    const filtered = privacyPolicyService.applySubmissionPolicy(metadata, standardPrivacy, {
      activityCapture: true,
      consoleCapture: false,
      networkCapture: true,
      storageKeysCapture: false,
    });

    expect(filtered.consoleErrors).toBeUndefined();
    expect(filtered.networkErrors).toHaveLength(1);
    expect(filtered.storageKeys).toBeUndefined();
    expect(filtered.userActivity).toHaveLength(1);
  });
});

it('keeps numbered notes without recreating a page on a private annotation', () => {
  const { filename, marks } = pageMarkGroup();
  const { number, rect, note } = marks[0]!;
  const reduced: SubmittedReportAnnotations = {
    version: 1,
    pageMarks: [{ filename, marks: [{ number, rect, note }] }],
  };
  expect(
    JSON.parse(JSON.stringify(privacyPolicyService.sanitizeAnnotations(reduced, euPrivacy)))
  ).toEqual(reduced);
});
