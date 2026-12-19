import { PageContext } from '../capture/context.js';
import { bufferReport, startAutoSync } from '../storage/report-buffer.js';
import {
  buildSubmitFormData,
  createSubmissionId,
  MAX_SUBMIT_FORM_BYTES,
  type SubmitFormDataInput,
} from './submit-form.js';
import { buildWidgetConfigUrl, WIDGET_API_PATH } from './config-url.js';
import type { RecordingQuality } from '@shared/recording-quality.js';
import type { UserActivityCapturePolicy } from '@shared/types';
import { t } from '../i18n/index.js';

// Start auto-sync on module load
startAutoSync();

export type { MediaItem } from './submit-form.js';

export interface SubmitReportInput extends SubmitFormDataInput {
  apiKey: string;
  serverUrl: string;
  metadata?: PageContext;
  ownerEmail?: string;
}

interface SubmitResponse {
  success: boolean;
  reportId?: string;
  duplicate?: boolean;
  queued?: boolean;
  message?: string;
  error?: string;
}

export interface SendOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export class CategoryChangedError extends Error {}

class SubmissionNetworkError extends Error {
  constructor() {
    super('Network request failed');
    this.name = 'SubmissionNetworkError';
  }
}

const REACHABILITY_TIMEOUT_MS = 5000;

/**
 * Check if we're online
 */
function isOnline(): boolean {
  return navigator.onLine !== false;
}

async function probeServer(url: string): Promise<Response | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REACHABILITY_TIMEOUT_MS);
  try {
    return await fetch(url, { cache: 'no-store', signal: controller.signal });
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function sendSubmitRequest(
  url: string,
  apiKey: string,
  formData: FormData,
  options: SendOptions
): Promise<SubmitResponse> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException('Upload canceled', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => options.signal?.removeEventListener('abort', abort);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(Math.min(1, event.loaded / event.total));
      }
    };
    xhr.onload = () => {
      cleanup();
      let result: SubmitResponse | null = null;
      try {
        result = JSON.parse(xhr.responseText) as SubmitResponse;
      } catch {
        result = null;
      }

      // A server without the /api/v2 routes on the same origin answers with its 404 instead
      // of a CORS failure, so the old server check runs for it too.
      if (xhr.status === 404 && result?.error === 'NOT_FOUND') {
        reject(new SubmissionNetworkError());
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300 || !result?.success) {
        if (
          result?.error &&
          [
            'INVALID_CATEGORY',
            'INVALID_DESTINATION',
            'INVALID_CATEGORY_FIELD',
            'INVALID_RATING',
            'INVALID_DESCRIPTION',
            'INVALID_TITLE',
          ].includes(result.error)
        ) {
          reject(new CategoryChangedError(result.message));
          return;
        }
        const fallback =
          xhr.status === 413
            ? t('submit.error.tooLarge')
            : `Failed to submit report (HTTP ${xhr.status})`;
        const message =
          result?.error === 'VIDEO_QUOTA_EXCEEDED'
            ? t('submit.error.videoQuota')
            : result?.message || result?.error || fallback;
        reject(new Error(message));
        return;
      }

      resolve(result);
    };
    xhr.onerror = () => {
      cleanup();
      reject(new SubmissionNetworkError());
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException('Upload canceled', 'AbortError'));
    };

    try {
      xhr.open('POST', url);
      xhr.setRequestHeader('x-api-key', apiKey);
      options.signal?.addEventListener('abort', abort, { once: true });
      xhr.send(formData);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/**
 * Submit a bug report to the server
 * If the submission fails due to network issues, the report is buffered for later retry
 */
export async function submitReport(
  input: SubmitReportInput,
  options: SendOptions = {}
): Promise<SubmitResponse> {
  const { apiKey, serverUrl } = input;
  const bufferedReport = {
    ...input,
    submissionId: input.submissionId ?? createSubmissionId(),
  };

  const { formData, byteSize } = buildSubmitFormData(bufferedReport);
  if (byteSize > MAX_SUBMIT_FORM_BYTES) {
    throw new Error(t('submit.error.tooLarge'));
  }

  const queueReport = async (): Promise<SubmitResponse> => {
    await bufferReport(bufferedReport);
    return { success: true, queued: true, message: t('submit.queued') };
  };

  if (!isOnline()) return queueReport();

  const url = new URL(`${WIDGET_API_PATH}/submit`, serverUrl);

  try {
    return await sendSubmitRequest(url.toString(), apiKey, formData, options);
  } catch (error) {
    if (!(error instanceof SubmissionNetworkError)) throw error;

    // A proxy that rejects the upload (413, 502, 504) usually omits CORS headers, so the
    // browser reports it like a dropped connection. If the server still answers a simple
    // request, the upload itself was refused and retrying it later would fail the same way.
    // Servers before 2.0 have no /api/v2 routes but still serve the unversioned config.
    // A 2.0 server answers that path with 410, which is not ok. Both checks run at once,
    // so a report is queued no later than with a single check.
    const [reachable, unversioned] = await Promise.all([
      probeServer(buildWidgetConfigUrl(apiKey, serverUrl)),
      probeServer(new URL(`/api/widget/config/${apiKey}`, serverUrl).href),
    ]);
    if (options.signal?.aborted) throw new DOMException('Upload canceled', 'AbortError');
    if (unversioned?.ok) throw new Error("This site's BugPin server must be updated to 2.0.");
    if (reachable) throw new Error(t('submit.error.rejected'));
    return queueReport();
  }
}

/**
 * Fetch widget configuration from the server
 */
export async function fetchWidgetConfig(
  apiKey: string,
  serverUrl: string,
  signal?: AbortSignal
): Promise<{
  portalUrl?: string | null;
  categories?: import('@shared/categories').CategoryItem[];
  dialogPriorities?: import('../config').WidgetConfig['dialogPriorities'];
  dialogDefaultPriority?: string;
  dialogShowPriority?: boolean;
  projectName: string;
  branding: object;
  features: {
    screenshot: boolean;
    annotation: boolean;
    attachments: boolean;
    consoleCapture: boolean;
    networkCapture: boolean;
    storageKeysCapture: boolean;
    userActivityCapture: UserActivityCapturePolicy;
    screenRecording?: boolean;
    recordingMicrophone?: boolean;
    liveAnnotation?: boolean;
  };
  liveAnnotationSelectorAttributes?: string[];
  maxRecordingDurationSeconds?: number;
  recordingQuality?: RecordingQuality;
  theme: string;
  position: string;
}> {
  const response = await fetch(buildWidgetConfigUrl(apiKey, serverUrl), {
    cache: 'no-store',
    signal,
  });
  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(result.message || 'Failed to fetch widget configuration');
  }

  return result.config;
}
