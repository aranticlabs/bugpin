import { z } from 'zod';
import { WORKFLOW_ID_PATTERN } from '@shared/types';
import { CATEGORY_ICONS } from '@shared/categories';
import { LAUNCHER_CAPTURE_ITEMS } from '@shared/launcher-forms';
import { WIDGET_PURPOSES } from '@shared/widget-profiles';
import {
  projectLanguageSchema,
  widgetCaptureSchema,
  widgetDialogColorsSchema,
  widgetDialogContentGlobalSchema,
  widgetLauncherButtonGlobalSchema,
  widgetDiagnosticsSchema,
} from '../middleware/validate.js';
import { invitationSchema, invitationTimingSchema } from './widget-invitation-schema.js';

const menuColors = widgetLauncherButtonGlobalSchema
  .pick({
    lightButtonColor: true,
    lightTextColor: true,
    lightButtonHoverColor: true,
    lightTextHoverColor: true,
    darkButtonColor: true,
    darkTextColor: true,
    darkButtonHoverColor: true,
    darkTextHoverColor: true,
  })
  .required();
const menuKey = z.union([
  z.string().regex(WORKFLOW_ID_PATTERN),
  z.enum(['@screenshot', '@live', '@recording']),
]);
const launcher = widgetLauncherButtonGlobalSchema.required().extend({
  visible: z.boolean(),
  launcherStyle: z.enum(['floating', 'edge']).optional(),
  edgeSide: z.enum(['left', 'right']).optional(),
  edgePosition: z.enum(['upper', 'center', 'lower']).optional(),
  formDisplay: z.enum(['dialog', 'drawer']).optional(),
  quickRate: z.boolean().optional(),
  menuColors: menuColors.optional(),
  menuIcons: z.record(menuKey, z.enum(CATEGORY_ICONS)).optional(),
  hiddenCaptureItems: z
    .array(z.enum(LAUNCHER_CAPTURE_ITEMS))
    .max(LAUNCHER_CAPTURE_ITEMS.length)
    .optional(),
  absentTexts: z
    .array(z.enum(['buttonText', 'tooltipText']))
    .max(2)
    .optional(),
});
const dialogContent = widgetDialogContentGlobalSchema.required().extend({
  absentTexts: z
    .array(z.enum(['title', 'titlePlaceholder', 'descriptionPlaceholder', 'submitButtonText']))
    .max(4)
    .optional(),
});
const capture = widgetCaptureSchema.required();
const categoryId = z.string().regex(WORKFLOW_ID_PATTERN);
const purpose = z.strictObject({
  enabled: z.boolean(),
  forms: z.strictObject({
    categoryIds: z.array(categoryId),
    defaultCategoryId: categoryId.nullable(),
  }),
  launcher,
  dialogContent,
  dialogColors: widgetDialogColorsSchema.required(),
  capture,
});

const config = z.strictObject({
  language: projectLanguageSchema.strict(),
  launcherMode: z.enum(['combined', 'separate']),
  combineOnMobile: z.boolean().optional(),
  combinedLauncher: launcher,
  reports: purpose.extend({ diagnostics: widgetDiagnosticsSchema.required() }),
  feedback: purpose.extend({
    invitations: z.strictObject({
      timing: invitationTimingSchema,
      // A resolved profile can contain 50 global and 50 project invitations.
      invitations: z
        .array(invitationSchema)
        .max(100)
        .refine(
          (items) => new Set(items.map((item) => item.id)).size === items.length,
          'Invitation IDs must be unique.'
        ),
    }),
  }),
});

const id = z.string().trim().min(1).max(128);
const name = z.string().trim().min(1).max(128);
export const widgetProfileSchemas = {
  create: z.strictObject({
    name,
    enabledPurposes: z
      .array(z.enum(WIDGET_PURPOSES))
      .min(1)
      .max(2)
      .refine((items) => new Set(items).size === items.length, 'Choose each purpose only once.'),
    sourceProfileId: id.optional(),
    assignToProjectId: id.optional(),
  }),
  update: z.strictObject({ name, config, expectedUpdatedAt: z.iso.datetime() }),
  duplicate: z.strictObject({ name }),
  default: z.strictObject({ profileId: id }),
  assign: z.strictObject({ profileId: id.nullable() }),
  delete: z.strictObject({ reassignTo: id.nullable().optional() }),
};
