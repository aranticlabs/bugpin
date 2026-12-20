import type { CategorySettings } from '@shared/categories';
import { LauncherForms } from '../../widget/launcher/LauncherForms';
import { useState } from 'react';
import type { AppSettings, LocaleCode } from '@shared/types';
import type { ColorMode } from '../../ThemeColorPicker';
import { SectionCard } from '../../settings/SectionCard';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs';
import { WidgetLauncherButtonSettingsForm } from '../../WidgetLauncherButtonSettingsForm';
import { LauncherPreviewCard, SettingsWithPreview } from '../../widget/WidgetSettingsLayout';
import { CustomSwitch, InheritedBadge, InheritedFields } from './ProjectSettingsControls';
import type { ProjectSettingsForm, UpdateProjectSettingsForm } from './projectSettingsForm';

export function ProjectLauncherSection({
  projectId,
  categories,
  form,
  update,
  globalSettings,
  previewLocale,
  onPreviewLocaleChange,
  colorMode,
  onColorModeChange,
}: {
  projectId: string;
  categories?: CategorySettings;
  form: ProjectSettingsForm;
  update: UpdateProjectSettingsForm;
  globalSettings: AppSettings | undefined;
  previewLocale: LocaleCode;
  onPreviewLocaleChange: (locale: LocaleCode) => void;
  colorMode: ColorMode;
  onColorModeChange: (mode: ColorMode) => void;
}) {
  const [tab, setTab] = useState('general');
  const { useCustomButton, buttonSettings } = form;
  const capture = {
    enableScreenRecording:
      (form.useCustomRecording ? form.recordingSettings.enableScreenRecording : undefined) ??
      globalSettings?.screenshot.enableScreenRecording ??
      false,
    enableLiveAnnotation:
      (form.useCustomLiveAnnotation
        ? form.liveAnnotationSettings.enableLiveAnnotation
        : undefined) ??
      globalSettings?.screenshot.enableLiveAnnotation ??
      true,
  };

  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-6">
      <TabsList>
        <TabsTrigger value="general">General</TabsTrigger>
        <TabsTrigger value="colors">Colors</TabsTrigger>
      </TabsList>
      <SettingsWithPreview
        preview={
          <LauncherPreviewCard
            categories={categories}
            launcher={buttonSettings}
            launcherGlobals={globalSettings}
            locale={previewLocale}
            mode={colorMode}
            editingColors={tab === 'colors'}
            capture={capture}
          />
        }
      >
        {(['general', 'colors'] as const).map((part) => (
          <TabsContent key={part} value={part} className="mt-0 space-y-4">
            {part === 'general' && <LauncherForms projectId={projectId} categories={categories} />}
            <SectionCard
              section={part === 'general' ? 'launcher' : 'launcherColors'}
              badge={!useCustomButton && <InheritedBadge />}
              action={
                <CustomSwitch
                  id="use-custom-settings"
                  label="Use custom launcher button settings"
                  checked={useCustomButton}
                  onCheckedChange={(checked) =>
                    update(
                      checked
                        ? { useCustomButton: true }
                        : { useCustomButton: false, buttonSettings: {} }
                    )
                  }
                />
              }
            >
              <InheritedFields
                custom={useCustomButton}
                defaultsPath="/settings/widget-defaults/launcher-button"
              >
                <WidgetLauncherButtonSettingsForm
                  categories={categories}
                  part={part}
                  value={buttonSettings}
                  onChange={(next) => update({ buttonSettings: next })}
                  globalSettings={globalSettings}
                  onPreviewLocaleChange={onPreviewLocaleChange}
                  disabled={!useCustomButton}
                  colorMode={colorMode}
                  onColorModeChange={onColorModeChange}
                />
              </InheritedFields>
            </SectionCard>
          </TabsContent>
        ))}
      </SettingsWithPreview>
    </Tabs>
  );
}
