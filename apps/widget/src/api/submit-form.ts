import { dataUrlToBlob, getExtensionFromDataUrl } from '../lib/data-url.js';
import {
  PAGE_MARK_LIMITS,
  withoutPageContext,
  type SubmittedCanvasAnnotation,
  type SubmittedPageMarkGroup,
  type SubmittedReportAnnotations,
} from '@shared/page-marks';
import type { MediaMetadata } from '@shared/media-metadata';

export type MediaData = { dataUrl: string; blob?: undefined } | { blob: Blob; dataUrl?: undefined };

export type MediaItem = MediaData &
  MediaMetadata & {
    timestamp?: Date;
    mimeType: string;
    /** Annotation Editor JSON (`{ objects }`) of this item */
    annotations?: object;
    /** Live annotation marks. The submitted image already shows them. */
    pageMarks?: Pick<SubmittedPageMarkGroup, 'page' | 'marks'>;
    /** The pixel ratio of a Live annotation pass image, for reducing it further. Not submitted. */
    imagePixelRatio?: number;
    baked?: boolean;
    source?: 'recording';
  };

export interface SubmitFormDataInput {
  submissionId?: string;
  categoryId?: string;
  expectedDestination?: 'reports' | 'feedback';
  rating?: number;
  invitationId?: string;
  invitationQuestion?: string;
  title?: string;
  description?: string;
  priority?: string;
  reporterEmail?: string;
  reporterName?: string;
  locale?: string;
  media?: MediaItem[];
  metadata?: object;
}

export const MAX_SUBMIT_FORM_BYTES = 256 * 1024 * 1024;

interface BuiltSubmitFormData {
  formData: FormData;
  byteSize: number;
}

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

export function getExtensionFromMimeType(mimeType: string): string {
  return EXTENSIONS[mimeType] || 'bin';
}

export function createSubmissionId(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto?.getRandomValues === 'function') crypto.getRandomValues(bytes);
  else bytes.forEach((_, index) => (bytes[index] = Math.random() * 256));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function getMediaBlob(item: MediaData): Blob {
  return item.blob ?? dataUrlToBlob(item.dataUrl);
}

function editorObjects(annotations: object | undefined): unknown[] {
  const objects = (annotations as { objects?: unknown } | undefined)?.objects;
  return Array.isArray(objects) ? objects : [];
}

const encoder = new TextEncoder();

/**
 * The `annotations` field of a submission. Entries are correlated with the uploads by the
 * filename they are uploaded under, so the server can resolve the stored file IDs.
 */
export function buildReportAnnotations(
  media: readonly MediaItem[],
  filenames: readonly string[]
): SubmittedReportAnnotations | undefined {
  const pageMarks: SubmittedPageMarkGroup[] = media.flatMap((item, index) =>
    item.pageMarks && item.pageMarks.marks.length > 0
      ? [{ filename: filenames[index], page: item.pageMarks.page, marks: item.pageMarks.marks }]
      : []
  );
  const canvasAnnotations: SubmittedCanvasAnnotation[] = media.flatMap((item, index) => {
    const objects = editorObjects(item.annotations);
    return objects.length > 0 && objects.length <= PAGE_MARK_LIMITS.maxCanvasObjects
      ? [{ filename: filenames[index], objects }]
      : [];
  });
  if (pageMarks.length === 0 && canvasAnnotations.length === 0) return undefined;

  const annotations: SubmittedReportAnnotations = { version: 1 };
  if (pageMarks.length > 0) annotations.pageMarks = pageMarks;
  if (canvasAnnotations.length > 0) {
    annotations.canvasAnnotations = canvasAnnotations.slice(
      0,
      PAGE_MARK_LIMITS.maxCanvasAnnotations
    );
    // Editor JSON holds the images of frosted regions and can outgrow the server's limit, which
    // would reject the whole report. The uploaded images show the drawings, so they are dropped.
    if (
      encoder.encode(JSON.stringify(annotations)).byteLength > PAGE_MARK_LIMITS.maxAnnotationsBytes
    ) {
      delete annotations.canvasAnnotations;
      if (!annotations.pageMarks) return undefined;
    }
  }
  return annotations;
}

export function privateMedia<T extends MediaItem>(items: T[]): T[] {
  return items.map((item) => {
    const copy = { ...item };
    delete copy.imagePixelRatio;
    if (item.pageMarks) copy.pageMarks = withoutPageContext(item.pageMarks);
    return copy;
  });
}

export function sanitizeSubmission<T extends SubmitFormDataInput>(input: T, force = false): T {
  if (
    !force &&
    input.expectedDestination !== 'feedback' &&
    (!input.categoryId || input.expectedDestination === 'reports')
  )
    return input;
  return { ...input, metadata: undefined, media: input.media && privateMedia(input.media) };
}

export function buildSubmitFormData(input: SubmitFormDataInput): BuiltSubmitFormData {
  input = sanitizeSubmission(input);
  const formData = new FormData();
  const media = input.media ?? [];
  const filenames = media.map((item, index) => {
    const extension =
      (item.dataUrl !== undefined && getExtensionFromDataUrl(item.dataUrl)) ||
      getExtensionFromMimeType(item.mimeType);
    const prefix =
      item.source === 'recording'
        ? 'recording'
        : item.mimeType.startsWith('video/')
          ? 'video'
          : 'screenshot';
    return `${prefix}-${index}.${extension}`;
  });
  const data = JSON.stringify({
    submissionId: input.submissionId,
    categoryId: input.categoryId,
    expectedDestination: input.expectedDestination,
    rating: input.rating,
    invitationId: input.invitationId,
    invitationQuestion: input.invitationQuestion,
    title: input.title,
    description: input.description,
    priority: input.priority,
    reporterEmail: input.reporterEmail,
    reporterName: input.reporterName,
    locale: input.locale,
    metadata: input.metadata,
    mediaCount: media.length,
    annotations: buildReportAnnotations(media, filenames),
    mediaMetadata: media.map((item, index) => ({
      filename: filenames[index],
      capturedAt: item.timestamp?.toISOString() ?? item.capturedAt,
      width: item.width || undefined,
      height: item.height || undefined,
      durationMs: item.durationMs === undefined ? undefined : Math.round(item.durationMs),
      recordingQuality: item.source === 'recording' ? item.recordingQuality : undefined,
    })),
  });
  let byteSize = encoder.encode(data).byteLength;

  formData.append('data', data);

  media.forEach((item, index) => {
    const blob = getMediaBlob(item);
    byteSize += blob.size;
    formData.append(item.source === 'recording' ? 'recording' : 'media', blob, filenames[index]);
  });

  return { formData, byteSize };
}
