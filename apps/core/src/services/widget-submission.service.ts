import type { ProfileCapture } from '@shared/widget-profiles';
import { categoriesService } from './categories.service.js';
import { Result } from '../utils/result.js';
import type { SubmissionInput } from './submission-intake.service.js';
import type { CategoryItem } from '@shared/categories';
import type {
  DiagnosticSettings,
  Project,
  ProjectLanguageSettings,
  SubmittedReportAnnotations,
} from '@shared/types';

interface WidgetSubmissionPolicy {
  category: CategoryItem;
  capture: ProfileCapture;
  diagnostics?: DiagnosticSettings;
  language: ProjectLanguageSettings;
}

export async function resolveWidgetSubmission(
  project: Project,
  input: SubmissionInput & { annotations?: SubmittedReportAnnotations },
  files: readonly { isRecording?: boolean }[] = []
): Promise<Result<WidgetSubmissionPolicy>> {
  const selected = await categoriesService.selectWidget(project, input.categoryId);
  if (!selected.success) return selected;
  const { category, config } = selected.value;
  if (input.expectedDestination && input.expectedDestination !== category.destination)
    return Result.fail('Category destination changed', 'INVALID_DESTINATION');

  const { capture } = config[category.destination];
  if (category.fields.media === 'hidden') {
    // Category-less clients cannot know that the form hides media. Their files are discarded.
    if (input.categoryId !== undefined && (files.length || input.annotations))
      return Result.fail('media is hidden', 'INVALID_CATEGORY_FIELD');
  } else if (!capture.enableScreenRecording && files.some((file) => file.isRecording)) {
    return Result.fail('Screen recording is disabled for this form.', 'SCREEN_RECORDING_DISABLED');
  }

  return Result.ok({
    category,
    capture,
    diagnostics:
      category.destination === 'reports' && category.diagnostics
        ? config.reports.diagnostics
        : undefined,
    language: config.language,
  });
}
