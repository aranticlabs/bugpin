import { DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES } from '@shared/types';
import type { AppSettings, ScreenshotSettings } from '@shared/types';
import { SectionCard, SectionLoading } from '../../components/settings/SectionCard';
import { LiveAnnotationSettingsForm } from '../../components/LiveAnnotationSettingsForm';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { useDraft, useSettings, useUpdateSettings } from '../../hooks/useSettings';
import { changedFields } from '../../lib/changedFields';

const fromSettings = (stored: Partial<AppSettings['screenshot']> = {}): ScreenshotSettings => ({
  enableLiveAnnotation: stored.enableLiveAnnotation ?? true,
  liveAnnotationSelectorAttributes: stored.liveAnnotationSelectorAttributes ?? [
    ...DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES,
  ],
});

export function LiveAnnotation() {
  const { data: settings, isLoading } = useSettings();
  const draft = useDraft<ScreenshotSettings>(settings && fromSettings(settings.screenshot));
  const mutation = useUpdateSettings({
    successMessage: 'Live annotation settings saved successfully',
  });

  // Live annotation settings live in the shared screenshot object, so only the changed fields are
  // sent and the server merges them into it.
  const save = async () => {
    try {
      await mutation.mutateAsync({ screenshot: draft.changes });
      draft.reset();
      return true;
    } catch {
      return false;
    }
  };

  if (isLoading || !draft.value) {
    return (
      <SectionCard section="liveAnnotation">
        <SectionLoading />
      </SectionCard>
    );
  }

  const value = draft.value;

  return (
    <SectionCard section="liveAnnotation">
      <UnsavedChangesGuard isDirty={draft.isDirty} onSave={save} onDiscard={draft.reset} />
      <LiveAnnotationSettingsForm
        value={value}
        onChange={(next) => draft.patch(changedFields(next, value))}
        disabled={mutation.isPending}
      />
    </SectionCard>
  );
}
