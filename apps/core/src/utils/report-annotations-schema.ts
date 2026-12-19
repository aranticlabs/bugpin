import { z } from 'zod';
import { PAGE_MARK_LIMITS, type SubmittedReportAnnotations } from '@shared/types';
import { dataAttributeNameSchema } from './live-annotation-settings.js';

const limits = PAGE_MARK_LIMITS;
const rectCoordinate = z.number().min(limits.minRectCoordinate).max(limits.maxRectCoordinate);
const rectEdgeLimit = limits.maxRectCoordinate + limits.rectEdgeTolerance;
const rectSchema = z
  .strictObject({
    x: rectCoordinate,
    y: rectCoordinate,
    width: rectCoordinate,
    height: rectCoordinate,
  })
  .refine(({ x, y, width, height }) => x + width <= rectEdgeLimit && y + height <= rectEdgeLimit, {
    message: 'Mark rectangle extends beyond the screenshot',
  });

const elementSchema = z.strictObject({
  selector: z.string().max(limits.maxSelectorLength),
  shadowHostSelectors: z
    .array(z.string().max(limits.maxShadowHostSelectorLength))
    .max(limits.maxShadowHostSelectors)
    .optional(),
  tag: z.string().min(limits.minTagLength).max(limits.maxTagLength),
  text: z.string().max(limits.maxTextLength).optional(),
  testAttribute: z
    .strictObject({
      name: dataAttributeNameSchema,
      value: z.string().max(limits.maxAttributeValueLength),
    })
    .optional(),
});

const markSchema = z.strictObject({
  number: z.number().int().min(limits.minMarkNumber).max(limits.maxMarkNumber),
  note: z.string().max(limits.maxNoteLength).optional(),
  rect: rectSchema,
  element: elementSchema.optional(),
});

const scrollOffset = z.number().min(limits.minScrollOffset).max(limits.maxScrollOffset);
const viewportDimension = z
  .number()
  .gt(limits.minViewportDimensionExclusive)
  .max(limits.maxViewportDimension);
const pageSchema = z.strictObject({
  url: z.string().max(limits.maxUrlLength),
  scrollX: scrollOffset,
  scrollY: scrollOffset,
  viewportWidth: viewportDimension,
  viewportHeight: viewportDimension,
  devicePixelRatio: z
    .number()
    .gt(limits.minDevicePixelRatioExclusive)
    .max(limits.maxDevicePixelRatio),
});

const filenameSchema = z.string().min(limits.minFilenameLength).max(limits.maxFilenameLength);
const pageMarkGroupSchema = z.strictObject({
  filename: filenameSchema,
  page: pageSchema.optional(),
  marks: z
    .array(markSchema)
    .min(limits.minMarksPerPass)
    .max(limits.maxMarksPerPass)
    .refine((marks) => new Set(marks.map((mark) => mark.number)).size === marks.length, {
      message: 'Mark numbers must be unique within a pass',
    }),
});

const canvasAnnotationSchema = z.strictObject({
  filename: filenameSchema.optional(),
  objects: z.array(z.unknown()).max(limits.maxCanvasObjects),
});

function hasUniqueFilenames(entries: { filename?: string }[]): boolean {
  const filenames = entries.flatMap(({ filename }) => (filename === undefined ? [] : [filename]));
  return new Set(filenames).size === filenames.length;
}

const encoder = new TextEncoder();
export const reportAnnotationsSchema = z
  .strictObject({
    version: z.literal(1),
    pageMarks: z
      .array(pageMarkGroupSchema)
      .max(limits.maxPageMarkGroups)
      .refine(hasUniqueFilenames, { message: 'Page mark filenames must be unique' })
      .refine(
        (groups) =>
          groups.reduce((count, group) => count + group.marks.length, 0) <=
          limits.maxMarksPerReport,
        { message: 'Too many marks in this report' }
      )
      .optional(),
    canvasAnnotations: z
      .array(canvasAnnotationSchema)
      .max(limits.maxCanvasAnnotations)
      .refine(hasUniqueFilenames, { message: 'Canvas annotation filenames must be unique' })
      .optional(),
  })
  .refine(
    (annotations) => {
      try {
        return encoder.encode(JSON.stringify(annotations)).length <= limits.maxAnnotationsBytes;
      } catch {
        return false;
      }
    },
    { message: 'Annotations must serialize within the maximum size' }
  ) satisfies z.ZodType<SubmittedReportAnnotations>;
