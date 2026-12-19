import { z } from 'zod';
import { submissionFields } from './submission-schema.js';
import { SUPPORTED_LOCALES, WORKFLOW_ID_PATTERN } from '@shared/types';
import { PORTAL_REPORT_SORTS } from '@shared/portal-types';

export const portalFeedbackQuerySchema = z
  .object({
    cursor: z
      .string()
      .min(1)
      .max(1024)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  })
  .strict();

export const portalReportQuerySchema = z
  .object({
    projectId: z.string().min(1).max(200).optional(),
    status: z.string().regex(WORKFLOW_ID_PATTERN).optional(),
    q: z
      .string()
      .trim()
      .max(200)
      .transform((value) => value || undefined)
      .optional(),
    sort: z.enum(PORTAL_REPORT_SORTS).default('updated'),
    groupByStatus: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    cursor: z
      .string()
      .min(1)
      .max(1024)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  })
  .strict()
  .refine((input) => !input.groupByStatus || !input.cursor || input.status !== undefined, {
    message: 'A board cursor requires a status',
    path: ['cursor'],
  });

export type PortalReportQuery = z.output<typeof portalReportQuerySchema>;

export const portalCursorSchema = z
  .object({
    sort: z.enum(PORTAL_REPORT_SORTS),
    at: z
      .string()
      .max(40)
      .refine((value) => Number.isFinite(Date.parse(value))),
    id: z.string().min(1).max(200),
  })
  .strict();

export type PortalReportCursor = z.output<typeof portalCursorSchema>;

export const portalMessageSchema = z
  .object({ body: z.string().trim().max(5000).default('') })
  .strict();
export const portalSubmissionSchema = z
  .object({
    projectId: z.string().min(1).max(200),
    ...submissionFields,
    priority: z.string().regex(WORKFLOW_ID_PATTERN).optional(),
    title: z.string().trim().min(4).max(500).optional(),
    description: z
      .string()
      .trim()
      .max(10000)
      .transform((value) => value || undefined)
      .optional(),
  })
  .strict();

export const portalProfileSchema = z
  .object({
    displayName: z
      .string()
      .transform((value) =>
        value
          .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
          .normalize('NFC')
          .trim()
      )
      .pipe(z.string().min(1).max(80))
      .optional(),
    locale: z.enum(SUPPORTED_LOCALES).optional(),
    emailUpdates: z.boolean().optional(),
  })
  .strict();
