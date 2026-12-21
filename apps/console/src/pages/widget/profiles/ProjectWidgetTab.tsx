import { useProfileProject } from '../../../hooks/useWidgetProfiles';
import { SettingsLoadingCard } from '../../../components/settings/ItemEditorControls';
import { ProfileEditor } from './ProfileEditor';
import { ProfileErrorMessage } from './ProfileControls';

export function ProjectWidgetTab({ projectId }: { projectId: string }) {
  const project = useProfileProject(projectId);
  if (!project.data)
    return project.error ? <ProfileErrorMessage error={project.error} /> : <SettingsLoadingCard />;
  return <ProfileEditor project={project.data} />;
}
