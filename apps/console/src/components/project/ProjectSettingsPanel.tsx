import { Spinner } from '../ui/spinner';
import { UnsavedChangesGuard } from '../UnsavedChangesGuard';
import { AutoSaveContext } from './settings/ProjectSettingsControls';
import { ProjectGeneralSection } from './settings/ProjectGeneralSection';
import { ProjectNotificationsSection } from './settings/ProjectNotificationsSection';
import { ProjectReporterPortalSection } from './settings/ProjectReporterPortalSection';
import { useProjectSettingsForm } from './settings/useProjectSettingsForm';

export type ProjectSettingsSection = 'general' | 'notifications' | 'reporter-portal';

interface ProjectSettingsPanelProps {
  projectId: string;
  section: ProjectSettingsSection;
}

export function ProjectSettingsPanel({ projectId, section }: ProjectSettingsPanelProps) {
  const settings = useProjectSettingsForm(projectId);
  const { form, update, globalSettings } = settings;
  if (settings.isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Spinner className="text-primary" />
      </div>
    );
  }

  return (
    <AutoSaveContext.Provider value={settings.requestSave}>
      <UnsavedChangesGuard
        isDirty={settings.isDirty}
        onSave={settings.save}
        onDiscard={settings.discard}
      />
      <div className="max-w-4xl space-y-6">
        {section === 'general' && (
          <ProjectGeneralSection
            form={form}
            update={update}
            assignableUsers={settings.assignableUsers}
            onRetrySettings={() => void settings.refetchGlobalSettings()}
            globalSettings={globalSettings}
          />
        )}

        {section === 'notifications' && (
          <ProjectNotificationsSection
            form={form}
            update={update}
            globalSettings={globalSettings}
          />
        )}
        {section === 'reporter-portal' && (
          <ProjectReporterPortalSection
            projectId={projectId}
            form={form}
            update={update}
            project={settings.project}
            globalSettings={globalSettings}
          />
        )}
      </div>
    </AutoSaveContext.Provider>
  );
}
