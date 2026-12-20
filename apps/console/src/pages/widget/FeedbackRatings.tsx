import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { publicCategories, type CategoryItem } from '@shared/categories';
import type {
  ProjectInvitations,
  InvitationSettings,
  Invitation,
} from '@shared/widget-invitations';
import { api } from '../../api/client';
import { LoadError } from '../../components/dashboard/LoadError';
import { SettingsLoadingCard } from '../../components/settings/ItemEditorControls';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SettingsCard } from '../../components/ui/settings-card';
import { SettingRow, SettingRows } from '../../components/ui/setting-row';
import { Switch } from '../../components/ui/switch';
import { FeedbackPreview } from '../../components/widget/FeedbackPreview';
import { InvitationEditor } from '../../components/widget/InvitationEditor';
import { SettingsWithPreview } from '../../components/widget/WidgetSettingsLayout';
import { useCategorySettings } from '../../hooks/useCategorySettings';
import { apiErrorMessage } from '../../lib/apiError';
import { categorySettingsPath, feedbackSettingsPath } from '../../lib/feedbackSettings';

interface Bundle {
  global: InvitationSettings;
  project?: ProjectInvitations;
}

function formDescription(item: CategoryItem) {
  const rating = item.preset === 'rating';
  const extra = rating ? item.fields.description : item.fields.rating;
  const base = rating ? 'One to five stars' : 'A written message';
  const field = rating ? 'comment' : 'star rating';
  return (
    base +
    (extra === 'hidden'
      ? ''
      : ` with ${extra === 'required' ? 'a required' : 'an optional'} ${field}`) +
    '. Goes to ' +
    (item.destination === 'feedback' ? 'Feedback.' : 'Reports.')
  );
}

export function FeedbackRatings({ projectId }: { projectId?: string }) {
  const client = useQueryClient();
  const path = projectId ? `/widget-invitations/${projectId}` : '/widget-invitations';
  const queryKey = ['widget-invitations', projectId];
  const invitations = useQuery({
    queryKey,
    queryFn: async () => (await api.get<Bundle>(path)).data,
  });
  const categories = useCategorySettings(projectId);
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const [customize, setCustomize] = useState(false);
  const [preview, setPreview] = useState<{ invitation: Invitation; revision: number }>();
  const reset = () => {
    setChanges({});
    setCustomize(false);
    setPreview(undefined);
  };
  if (!categories.data)
    return categories.isError ? (
      <LoadError what="categories" onRetry={() => void categories.refetch()} />
    ) : (
      <SettingsLoadingCard />
    );
  const { categories: saved, isCustom } = categories.data;
  const inherited = projectId && !isCustom && !customize;
  const draft = {
    ...saved,
    categories: saved.categories.map((item) =>
      !item.archived && item.id !== saved.defaultCategoryId && typeof changes[item.id] === 'boolean'
        ? { ...item, public: changes[item.id] }
        : item
    ),
  };
  const dirty = draft.categories.some(
    (item, index) => item.public !== saved.categories[index].public
  );
  const forms = draft.categories.filter(
    (item) => !item.archived && (item.preset === 'rating' || item.preset === 'feedback')
  );
  const visible = publicCategories(draft);
  const advanced = categorySettingsPath(projectId);
  return (
    <SettingsWithPreview
      preview={
        <FeedbackPreview
          key={JSON.stringify([visible.map((item) => item.id), preview?.revision])}
          categories={visible}
          invitation={preview?.invitation}
        />
      }
    >
      <UnsavedChangesGuard
        isDirty={dirty}
        guardedSearchParams={['tab']}
        onDiscard={reset}
        onSave={async () => {
          await categories.save(draft);
          reset();
          return true;
        }}
      />
      <SettingsCard
        title="What visitors can send"
        description="Turn on a form to add it to the launcher. Visitors can use it without an invitation."
        contentClassName="space-y-4"
      >
        {projectId && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            {inherited ? (
              <>
                <span>
                  Using{' '}
                  <Link className="underline" to={feedbackSettingsPath()}>
                    global categories
                  </Link>
                  .
                </span>
                <Button size="sm" variant="outline" onClick={() => setCustomize(true)}>
                  Customize for this project
                </Button>
              </>
            ) : isCustom ? (
              <>
                <span>This project has its own categories.</span>
                <Link className="underline" to={advanced}>
                  Manage or restore global categories
                </Link>
              </>
            ) : (
              <>
                <span>
                  Saving will copy all categories to this project. Future global changes won’t
                  apply.
                </span>
                <Button size="sm" variant="outline" onClick={reset}>
                  Keep global categories
                </Button>
              </>
            )}
          </div>
        )}
        <SettingRows>
          {forms.map((item) => (
            <SettingRow
              key={item.id}
              label={item.label}
              htmlFor={`visible-${item.id}`}
              description={formDescription(item)}
            >
              {inherited ? (
                <Badge variant="outline">{item.public ? 'On' : 'Off'}</Badge>
              ) : item.id === draft.defaultCategoryId ? (
                <Link to={advanced} className="text-sm underline">
                  Change default to turn off
                </Link>
              ) : (
                <Switch
                  id={`visible-${item.id}`}
                  checked={item.public}
                  onCheckedChange={(value) => {
                    setChanges({ ...changes, [item.id]: value });
                    setPreview(undefined);
                  }}
                />
              )}
            </SettingRow>
          ))}
        </SettingRows>
        <div className="space-y-2 text-sm text-muted-foreground">
          {(!forms.some((item) => item.preset === 'rating') ||
            !forms.some((item) => item.preset === 'feedback')) && (
            <p>Missing a form? Restore or add a Feedback or Rating category in Report Settings.</p>
          )}
          <p>
            Public forms also appear in the Reporter Portal when it’s enabled.{' '}
            {!projectId && 'Projects with custom categories keep their own settings.'}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <a
              className="underline xl:hidden"
              href="#feedback-preview"
              onClick={(event) => {
                event.preventDefault();
                document.getElementById('feedback-preview')?.focus();
              }}
            >
              Try the launcher
            </a>
            <Link to={advanced} className="underline">
              Manage fields and destinations
            </Link>
            <Link
              to={
                projectId
                  ? `/projects/${projectId}?tab=launcher`
                  : '/settings/widget-defaults/launcher-button'
              }
              className="underline"
            >
              Launcher settings
            </Link>
          </div>
        </div>
      </SettingsCard>
      {invitations.data ? (
        <InvitationEditor
          key={projectId}
          global={invitations.data.global}
          project={invitations.data.project}
          categories={draft.categories}
          onResetPreview={() => setPreview(undefined)}
          onPreview={(item) => {
            setPreview((previous) => ({
              invitation: item,
              revision: (previous?.revision ?? 0) + 1,
            }));
          }}
          onSave={async (settings) => {
            try {
              const { data } = await api.put<Bundle>(path, settings);
              client.setQueryData(queryKey, data);
              void client.invalidateQueries({ queryKey: ['widget-invitations'] });
              toast.success('Invitations saved');
            } catch (error) {
              toast.error(apiErrorMessage(error, 'Could not save invitations'));
              throw error;
            }
          }}
        />
      ) : invitations.isError ? (
        <LoadError what="invitations" onRetry={() => void invitations.refetch()} />
      ) : (
        <SettingsLoadingCard />
      )}
    </SettingsWithPreview>
  );
}
