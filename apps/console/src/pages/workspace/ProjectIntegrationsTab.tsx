import { ProjectIntegrations } from '../../components/project/ProjectIntegrations';
import { Webhooks } from '../settings/Webhooks';

export function ProjectIntegrationsTab({ projectId }: { projectId: string }) {
  return (
    <>
      <ProjectIntegrations projectId={projectId} />
      <Webhooks projectId={projectId} />
    </>
  );
}
