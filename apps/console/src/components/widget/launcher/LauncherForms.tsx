import { Link } from 'react-router-dom';
import { publicCategories, type CategorySettings } from '@shared/categories';
import { feedbackSettingsPath } from '../../../lib/feedbackSettings';
import { Badge } from '../../ui/badge';
import { Button } from '../../ui/button';
import { SettingsCard } from '../../ui/settings-card';

export function LauncherForms({
  categories,
  projectId,
}: {
  categories?: CategorySettings;
  projectId?: string;
}) {
  const forms = publicCategories(categories);
  return (
    <SettingsCard
      title="Launcher forms"
      description={
        forms.length > 1
          ? 'Visitors choose a form when they open the launcher.'
          : 'The launcher opens this form directly.'
      }
      contentClassName="flex flex-wrap items-center gap-2"
    >
      {forms.map((item) => (
        <Badge key={item.id} variant="secondary">
          {item.label}
        </Badge>
      ))}
      <Button asChild size="sm" variant="link" className="px-1">
        <Link to={feedbackSettingsPath(projectId)}>Configure Feedback &amp; Ratings</Link>
      </Button>
    </SettingsCard>
  );
}
