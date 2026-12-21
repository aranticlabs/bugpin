import {
  defaultWidgetProfileConfig,
  enabledPurposes,
  resolveUploadLimits,
  type WidgetPurpose,
  type ProfileLauncher,
} from '@shared/widget-profiles';
import type { LocaleCode, Project } from '@shared/types';
import type { CategoryItem } from '@shared/categories';
import { isCompactRating } from '@shared/launcher-forms';
import { LauncherMenuFields } from './LauncherMenuFields';
import { useSettings } from '../../../hooks/useSettings';
import { SectionCard, ResetToDefaultButton } from '../../../components/settings/SectionCard';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../../components/ui/tabs';
import { WidgetLauncherButtonSettingsForm } from '../../../components/WidgetLauncherButtonSettingsForm';
import {
  WidgetDialogContentForm,
  dialogContentErrors,
} from '../../../components/WidgetDialogContentForm';
import { WidgetDialogSettingsForm } from '../../../components/WidgetDialogSettingsForm';
import { DiagnosticsSettingsForm } from '../../../components/DiagnosticsSettingsForm';
import { RecordingSettingsForm } from '../../../components/RecordingSettingsForm';
import { ScreenshotSettingsForm } from '../../../components/ScreenshotSettingsForm';
import { LiveAnnotationSettingsForm } from '../../../components/LiveAnnotationSettingsForm';
import type { ColorMode } from '../../../components/ThemeColorPicker';
import type { ProfileFieldsProps } from './ProfileForms';

const defaults = defaultWidgetProfileConfig();

export function CaptureFields({
  config,
  onChange,
  purpose,
  project,
}: ProfileFieldsProps & { purpose: WidgetPurpose; project?: Project }) {
  const { data: settings } = useSettings();
  const value = config[purpose].capture;
  const props = {
    value,
    onChange: (capture: typeof value) =>
      onChange({ ...config, [purpose]: { ...config[purpose], capture } }),
  };
  const limits = resolveUploadLimits(settings?.uploadLimits, project?.settings?.uploadLimits);
  return (
    <>
      <SectionCard section="screenshot">
        <ScreenshotSettingsForm {...props} />
      </SectionCard>
      <SectionCard section="recording">
        <RecordingSettingsForm {...props} maxVideoUploadSizeMb={limits.maxVideoUploadSizeMb} />
      </SectionCard>
      <SectionCard section="liveAnnotation">
        <LiveAnnotationSettingsForm {...props} />
      </SectionCard>
      {purpose === 'reports' ? (
        <SectionCard section="diagnostics">
          <DiagnosticsSettingsForm
            value={config.reports.diagnostics}
            onChange={(diagnostics) =>
              onChange({ ...config, reports: { ...config.reports, diagnostics } })
            }
            euPrivacyMode={settings?.privacy?.euPrivacyMode}
            disabled={!settings}
          />
        </SectionCard>
      ) : (
        <p className="text-sm text-muted-foreground">
          Feedback and ratings never include diagnostics.
        </p>
      )}
    </>
  );
}

export function AppearanceFields({
  config,
  onChange,
  purpose,
  forms,
  launcher,
  mode,
  setMode,
  onLocale,
  tab,
  onTabChange,
}: ProfileFieldsProps & {
  purpose: WidgetPurpose;
  forms: CategoryItem[];
  launcher: boolean;
  mode: ColorMode;
  setMode: (mode: ColorMode) => void;
  onLocale: (locale: LocaleCode) => void;
  tab: string;
  onTabChange: (tab: string) => void;
}) {
  const both = enabledPurposes(config).length === 2;
  const combined = both && config.launcherMode === 'combined';
  const settings = config[purpose];
  const button = combined ? config.combinedLauncher : settings.launcher;
  const defaultButton = combined ? defaults.combinedLauncher : defaults[purpose].launcher;
  const buttonProps = {
    value: button,
    onChange: (next: ProfileLauncher) =>
      onChange(
        combined
          ? { ...config, combinedLauncher: next }
          : { ...config, [purpose]: { ...settings, launcher: next } }
      ),
  };
  const colorProps = { colorMode: mode, onColorModeChange: setMode };
  const resetColors = () =>
    Object.fromEntries(
      Object.entries(launcher ? defaultButton : defaults[purpose].dialogColors).filter(([key]) =>
        key.startsWith(mode)
      )
    );
  const content = settings.dialogContent;
  const changeContent = (dialogContent: typeof content) =>
    onChange({ ...config, [purpose]: { ...settings, dialogContent } });
  const changeColors = (dialogColors: typeof settings.dialogColors) =>
    onChange({ ...config, [purpose]: { ...settings, dialogColors } });
  return (
    <>
      {!launcher && purpose === 'feedback' && forms.some(isCompactRating) && (
        <p className="text-sm text-muted-foreground">
          The rating bubble uses these colors and its own text. Use Invitations to ask for a rating
          automatically.
        </p>
      )}
      <Tabs value={tab} onValueChange={onTabChange}>
        <TabsList>
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="colors">Colors</TabsTrigger>
          {launcher && <TabsTrigger value="menu">Menu</TabsTrigger>}
        </TabsList>
        <TabsContent value="general" className="mt-4">
          <SectionCard section={launcher ? 'launcher' : 'dialogContent'} showHeader={false}>
            <div className="space-y-4">
              {launcher ? (
                <WidgetLauncherButtonSettingsForm
                  {...buttonProps}
                  forms={forms}
                  buttonTextError={
                    button.buttonText && !button.buttonText.en.trim()
                      ? 'English value is required'
                      : undefined
                  }
                  onPreviewLocaleChange={onLocale}
                />
              ) : (
                <WidgetDialogContentForm
                  purpose={purpose}
                  forms={forms}
                  value={content}
                  onChange={changeContent}
                  errors={dialogContentErrors(content)}
                  onPreviewLocaleChange={onLocale}
                />
              )}
              <ResetToDefaultButton
                onReset={() => {
                  if (!launcher) return changeContent(defaults[purpose].dialogContent);
                  const general = Object.fromEntries(
                    Object.entries(defaultButton).filter(
                      ([key]) =>
                        !key.startsWith('dark') &&
                        !key.startsWith('light') &&
                        key !== 'visible' &&
                        key !== 'showCaptureItems' &&
                        key !== 'hiddenCaptureItems' &&
                        key !== 'menuColors' &&
                        key !== 'menuIcons'
                    )
                  );
                  buttonProps.onChange({
                    ...button,
                    ...general,
                    launcherStyle:
                      both && !combined && purpose === 'feedback' ? 'edge' : 'floating',
                    formDisplay: undefined,
                    quickRate: undefined,
                  });
                }}
              />
            </div>
          </SectionCard>
        </TabsContent>
        <TabsContent value="colors" className="mt-4">
          <SectionCard section={launcher ? 'launcherColors' : 'dialog'} showHeader={false}>
            <div className="space-y-4">
              {launcher ? (
                <WidgetLauncherButtonSettingsForm {...buttonProps} {...colorProps} part="colors" />
              ) : (
                <WidgetDialogSettingsForm
                  value={settings.dialogColors}
                  onChange={changeColors}
                  {...colorProps}
                />
              )}
              <ResetToDefaultButton
                label={mode === 'dark' ? 'Reset to Dark Default' : 'Reset to Light Default'}
                onReset={() =>
                  launcher
                    ? buttonProps.onChange({ ...button, ...resetColors() })
                    : changeColors({ ...settings.dialogColors, ...resetColors() })
                }
              />
            </div>
          </SectionCard>
        </TabsContent>
        {launcher && (
          <TabsContent value="menu" className="mt-4">
            <LauncherMenuFields
              {...buttonProps}
              config={config}
              forms={forms}
              mode={mode}
              setMode={setMode}
            />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}
