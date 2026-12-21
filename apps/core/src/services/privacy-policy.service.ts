import {
  type DiagnosticSettings,
  type PageMarkElement,
  type PrivacySettings,
  type ReportMetadata,
  type SubmittedReportAnnotations,
  type UserActivityCapturePolicy,
} from '@shared/types';
import { redactSensitiveText, stripUrlQueryAndFragment } from '@shared/privacy';
import { logger } from '../utils/logger.js';

export interface DiagnosticCapturePolicy {
  consoleCapture: boolean;
  networkCapture: boolean;
  storageKeysCapture: boolean;
  userActivityCapture: UserActivityCapturePolicy;
}

function sanitizeUrl(value: string | undefined, minimizeUrls: boolean): string | undefined {
  if (!value) return undefined;
  const sanitized = minimizeUrls ? stripUrlQueryAndFragment(value) : value;
  return redactSensitiveText(sanitized);
}

function sanitizeMetadata(metadata: ReportMetadata, minimizeUrls: boolean): ReportMetadata {
  return {
    ...metadata,
    url: sanitizeUrl(metadata.url, minimizeUrls),
    title: metadata.title ? redactSensitiveText(metadata.title) : undefined,
    referrer: sanitizeUrl(metadata.referrer, minimizeUrls),
    consoleErrors: metadata.consoleErrors?.map((entry) => ({
      ...entry,
      message: redactSensitiveText(entry.message),
      source: sanitizeUrl(entry.source, minimizeUrls),
    })),
    networkErrors: metadata.networkErrors?.map((entry) => ({
      ...entry,
      url: sanitizeUrl(entry.url, minimizeUrls) ?? '',
      statusText: redactSensitiveText(entry.statusText),
    })),
    userActivity: metadata.userActivity?.map((entry) => ({
      ...entry,
      text: entry.text ? redactSensitiveText(entry.text) : undefined,
      url: sanitizeUrl(entry.url, minimizeUrls),
    })),
    storageKeys: metadata.storageKeys
      ? {
          cookies: metadata.storageKeys.cookies.map(redactSensitiveText),
          localStorage: metadata.storageKeys.localStorage.map(redactSensitiveText),
          sessionStorage: metadata.storageKeys.sessionStorage.map(redactSensitiveText),
        }
      : undefined,
  };
}

function sanitizeMarkElement(element: PageMarkElement): PageMarkElement {
  return {
    ...element,
    selector: redactSensitiveText(element.selector),
    shadowHostSelectors: element.shadowHostSelectors?.map(redactSensitiveText),
    text: element.text === undefined ? undefined : redactSensitiveText(element.text),
    testAttribute: element.testAttribute && {
      name: element.testAttribute.name,
      value: redactSensitiveText(element.testAttribute.value),
    },
  };
}

export const privacyPolicyService = {
  sanitizeAnnotations(
    annotations: SubmittedReportAnnotations,
    privacy: PrivacySettings | undefined
  ): SubmittedReportAnnotations {
    if (!annotations.pageMarks) return annotations;

    return {
      ...annotations,
      pageMarks: annotations.pageMarks.map((group) => ({
        ...group,
        page: group.page && {
          ...group.page,
          url: sanitizeUrl(group.page.url, privacy?.euPrivacyMode === true) ?? '',
        },
        marks: group.marks.map((mark) =>
          mark.element ? { ...mark, element: sanitizeMarkElement(mark.element) } : mark
        ),
      })),
    };
  },

  resolveDiagnosticPolicy(
    privacy: PrivacySettings | undefined,
    diagnostics: DiagnosticSettings | undefined
  ): DiagnosticCapturePolicy {
    return {
      consoleCapture: diagnostics?.consoleCapture ?? false,
      networkCapture: diagnostics?.networkCapture ?? false,
      storageKeysCapture: diagnostics?.storageKeysCapture ?? false,
      userActivityCapture:
        diagnostics?.activityCapture && !privacy?.euPrivacyMode ? 'automatic' : 'disabled',
    };
  },

  applySubmissionPolicy(
    metadata: ReportMetadata,
    privacy: PrivacySettings | undefined,
    diagnostics: DiagnosticSettings
  ): ReportMetadata {
    const policy = this.resolveDiagnosticPolicy(privacy, diagnostics);
    const submittedActivityCount = metadata.userActivity?.length ?? 0;
    const filtered = sanitizeMetadata(metadata, privacy?.euPrivacyMode === true);

    if (!policy.consoleCapture) {
      delete filtered.consoleErrors;
    }
    if (!policy.networkCapture) {
      delete filtered.networkErrors;
    }
    if (!policy.storageKeysCapture) {
      delete filtered.storageKeys;
    }

    if (policy.userActivityCapture === 'disabled') {
      delete filtered.userActivity;
    }

    if (submittedActivityCount > 0 && !filtered.userActivity) {
      logger.warn('Discarded user activity that did not satisfy the current privacy policy', {
        policy: policy.userActivityCapture,
        activityCount: submittedActivityCount,
      });
    }

    return filtered;
  },
};
