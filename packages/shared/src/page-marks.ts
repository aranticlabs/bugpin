export interface PageMarkRect {
  /** Normalized 0..1 coordinates relative to the captured screenshot */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageMarkElement {
  /** Primary CSS selector within the document or innermost shadow root */
  selector: string;
  /** Host-to-innermost shadow host selectors when targeting open Shadow DOM */
  shadowHostSelectors?: string[];
  tag: string;
  text?: string;
  /** First configured preferred attribute found on the element */
  testAttribute?: { name: string; value: string };
}

export interface PageMark {
  number: number;
  note?: string;
  rect: PageMarkRect;
  /** Absent for region boxes */
  element?: PageMarkElement;
}

export interface PageMarkPage {
  url: string;
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio: number;
}

export interface StoredPageMarkGroup {
  /** Persisted files.id, resolved on the server after saving submitted files */
  fileId: string;
  /** Submitted filename used to correlate uploads before file IDs exist */
  filename: string;
  page?: PageMarkPage;
  marks: PageMark[];
}

export interface ReportAnnotations {
  version: 1;
  pageMarks?: StoredPageMarkGroup[];
  canvasAnnotations?: Array<{ fileId?: string; filename?: string; objects: unknown[] }>;
}

/**
 * The stored Live annotation passes that have marks. Tolerates values stored by other versions,
 * so readers never throw on an unexpected shape.
 */
export function storedPageMarkGroups(
  annotations: ReportAnnotations | null | undefined
): StoredPageMarkGroup[] {
  if (annotations?.version !== 1 || !Array.isArray(annotations.pageMarks)) return [];
  return annotations.pageMarks.filter(
    (group) =>
      typeof group === 'object' &&
      group !== null &&
      Array.isArray(group.marks) &&
      group.marks.length > 0 &&
      (group.page === undefined || (typeof group.page === 'object' && group.page !== null))
  );
}

export type SubmittedPageMarkGroup = Omit<StoredPageMarkGroup, 'fileId'>;
export type SubmittedCanvasAnnotation = Omit<
  NonNullable<ReportAnnotations['canvasAnnotations']>[number],
  'fileId'
>;
export type SubmittedReportAnnotations = Omit<
  ReportAnnotations,
  'pageMarks' | 'canvasAnnotations'
> & {
  pageMarks?: SubmittedPageMarkGroup[];
  canvasAnnotations?: SubmittedCanvasAnnotation[];
};

export const PAGE_MARK_LIMITS = {
  minMarksPerPass: 1,
  maxMarksPerPass: 25,
  maxMarksPerReport: 100,
  minMarkNumber: 1,
  maxMarkNumber: 25,
  maxPageMarkGroups: 100,
  maxNoteLength: 500,
  maxSelectorLength: 500,
  maxShadowHostSelectors: 5,
  maxShadowHostSelectorLength: 300,
  maxTextLength: 200,
  maxAttributeNameLength: 64,
  maxAttributeValueLength: 120,
  maxSelectorAttributes: 10,
  minTagLength: 1,
  maxTagLength: 64,
  maxUrlLength: 2048,
  minRectCoordinate: 0,
  maxRectCoordinate: 1,
  rectEdgeTolerance: 1e-6,
  minScrollOffset: -10_000_000,
  maxScrollOffset: 10_000_000,
  minViewportDimensionExclusive: 0,
  maxViewportDimension: 65_535,
  minDevicePixelRatioExclusive: 0,
  maxDevicePixelRatio: 16,
  minFilenameLength: 1,
  maxFilenameLength: 255,
  maxCanvasAnnotations: 100,
  maxCanvasObjects: 500,
  maxAnnotationsBytes: 512 * 1024,
} as const;

export const DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES = [
  'data-testid',
  'data-cy',
  'data-test',
  'data-qa',
] as const;

export const DATA_ATTRIBUTE_NAME_PATTERN = /^data-[a-z0-9][a-z0-9_.-]*$/;

export function withoutPageContext({ marks }: { marks: PageMark[] }): { marks: PageMark[] } {
  return { marks: marks.map(({ number, rect, note }) => ({ number, rect, note })) };
}
