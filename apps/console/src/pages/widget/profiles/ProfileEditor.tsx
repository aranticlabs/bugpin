import { useState } from 'react';
import {
  Link,
  Navigate,
  matchPath,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { toast } from 'sonner';
import {
  effectiveForms,
  enabledPurposes,
  type WidgetProfile,
  type WidgetPurpose,
} from '@shared/widget-profiles';
import type { CategoryItem } from '@shared/categories';
import { isInvitationCategory, type Invitation } from '@shared/widget-invitations';
import type { Project, LocaleCode } from '@shared/types';
import {
  useProfileCatalogs,
  useProfileProjects,
  useWidgetProfiles,
  useWidgetProfile,
  useUpdateWidgetProfile,
} from '../../../hooks/useWidgetProfiles';
import { useColorMode } from '../../../hooks/useColorMode';
import { sameValue } from '../../../lib/changedFields';
import { legacyProfileTab } from '../../../lib/legacyRoutes';
import { UnsavedChangesGuard } from '../../../components/UnsavedChangesGuard';
import { UnsavedChangesDialog } from '../../../components/UnsavedChangesDialog';
import { SettingsLoadingCard } from '../../../components/settings/ItemEditorControls';
import { profileValidation } from './profileValidation';
import { LanguageSettingsForm } from '../../../components/LanguageSettingsForm';
import { SectionCard } from '../../../components/settings/SectionCard';
import { InvitationEditor } from '../../../components/widget/InvitationEditor';
import { Button } from '../../../components/ui/button';
import { Tabs, TabsList, TabsContent, TabsTrigger } from '../../../components/ui/tabs';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from '../../../components/ui/select';
import {
  ProfileErrorMessage,
  Usage,
  profilesPath,
  purposeLabels,
  staleProfile,
} from './ProfileControls';
import { ProfileHeader } from './ProfileHeader';
import { ProfileForms } from './ProfileForms';
import { AppearanceFields, CaptureFields } from './ProfileFields';
import { LauncherList } from './LauncherList';
import { ProfilePreview } from './ProfilePreview';

const tabs = {
  forms: 'Forms',
  launcher: 'Launcher',
  dialog: 'Dialog',
  capture: 'Capture',
  invitations: 'Invitations',
  language: 'Language',
};

export function DefaultProfileRedirect() {
  const { tab } = useParams();
  const { hash } = useLocation();
  const profiles = useWidgetProfiles();
  const current = profiles.data?.find((p) => p.isDefault);
  if (!profiles.data)
    return profiles.error ? (
      <ProfileErrorMessage error={profiles.error} />
    ) : (
      <SettingsLoadingCard />
    );
  return (
    <Navigate
      replace
      to={
        current
          ? profilesPath +
            '/' +
            current.id +
            '/' +
            (legacyProfileTab(tab ?? null) ?? 'forms') +
            hash
          : profilesPath
      }
    />
  );
}

export function ProfileEditor({ project }: { project?: Project }) {
  const { profileId, tab: routeTab } = useParams();
  const list = useWidgetProfiles();
  const assigned = project
    ? (project.widgetProfileId ?? list.data?.find((p) => p.isDefault)?.id)
    : profileId;
  const [draft, setDraft] = useState<WidgetProfile>();
  const id = draft?.id ?? assigned ?? '';
  const query = useWidgetProfile(id);
  const projects = useProfileProjects();
  const catalogs = useProfileCatalogs();
  const update = useUpdateWidgetProfile(id);
  const [pending, setPending] = useState<() => void>();
  const [purposeChoice, setPurpose] = useState<WidgetPurpose>('reports');
  const [projectChoice, setProject] = useState('');
  const [appearanceTab, setAppearanceTab] = useState('general');
  const [locale, setLocale] = useState<LocaleCode>();
  const [mode, setMode] = useColorMode();
  const [previewInvitation, setInvitation] = useState<{ profileId: string; item: Invitation }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { search, hash } = useLocation();
  const requested = project ? params.get('profileTab') : routeTab;
  const error = query.error ?? list.error ?? projects.error ?? catalogs.error;
  const profile = draft ?? query.data;
  const summary = list.data?.find((p) => p.id === id);
  if (!profile || !list.data || !projects.data || !catalogs.data || !summary) {
    if (error) return <ProfileErrorMessage error={error} />;
    if (list.data && !summary)
      return (
        <p>
          Profile unavailable.{' '}
          <Link className="underline" to={profilesPath}>
            View profiles
          </Link>
        </p>
      );
    return <SettingsLoadingCard />;
  }
  const profiles = list.data;
  const { config } = profile;
  const active = enabledPurposes(config);
  const tab =
    requested &&
    Object.prototype.hasOwnProperty.call(tabs, requested) &&
    !(requested === 'invitations' && !config.feedback.enabled) &&
    active.length
      ? requested
      : 'forms';
  const purpose =
    tab === 'invitations'
      ? 'feedback'
      : active.includes(purposeChoice)
        ? purposeChoice
        : (active[0] ?? 'reports');
  const combined = active.length === 2 && config.launcherMode === 'combined';
  const showPurpose = tab === 'capture' || tab === 'dialog';
  const { global, projects: overrides } = catalogs.data;
  const previewId = project?.id ?? projectChoice;
  const catalog = overrides[previewId] ?? global;
  const forms = (p: WidgetPurpose) => effectiveForms(config, catalog, p).categories;
  const selectedForms = (p: WidgetPurpose) =>
    [global, ...Object.values(overrides)].flatMap(
      (source) => effectiveForms(config, source, p).categories
    );
  function invitationChoices() {
    const choices = new Map<string, CategoryItem>();
    for (const form of selectedForms('feedback')) {
      if (isInvitationCategory(form) && !choices.has(form.id)) choices.set(form.id, form);
    }
    return config.feedback.forms.categoryIds.flatMap((id) => choices.get(id) ?? []);
  }
  const issues = profileValidation(profile, summary, catalogs.data);
  const change = (next: WidgetProfile) => {
    setDraft(sameValue(next, query.data) ? undefined : next);
    if (!staleProfile(update.error)) update.reset();
  };
  const fieldProps = {
    config,
    onChange: (config: WidgetProfile['config']) => change({ ...profile, config }),
  };
  const discard = () => {
    setDraft(undefined);
    update.reset();
    setInvitation(undefined);
  };
  const save = async () => {
    if (!draft) return true;
    if (issues.length || update.isPending) return false;
    try {
      await update.mutateAsync({
        name: draft.name.trim(),
        config: draft.config,
        expectedUpdatedAt: draft.updatedAt,
      });
      setDraft(undefined);
      toast.success('Widget profile saved');
      return true;
    } catch {
      return false;
    }
  };
  function selectTab(next: string) {
    setInvitation(undefined);
    setAppearanceTab('general');
    setLocale(undefined);
    if (project) {
      const search = new URLSearchParams(params);
      search.set('profileTab', next);
      setParams(search);
    } else navigate(profilesPath + '/' + id + '/' + next);
  }
  function beforeChange(action: () => void) {
    if (draft) setPending(() => action);
    else action();
  }
  const fallbackParams = new URLSearchParams(params);
  if (project) fallbackParams.set('profileTab', 'forms');
  const invitation =
    tab === 'invitations' && previewInvitation?.profileId === id
      ? previewInvitation.item
      : undefined;
  const initialView =
    tab === 'invitations'
      ? 'invitations'
      : tab === 'dialog' || tab === 'language'
        ? 'dialog'
        : 'page';
  const purposeFields =
    tab === 'launcher' || tab === 'dialog' ? (
      <AppearanceFields
        key={purpose}
        {...fieldProps}
        launcher={tab === 'launcher'}
        purpose={purpose}
        forms={
          tab === 'dialog'
            ? selectedForms(purpose)
            : combined
              ? active.flatMap(forms)
              : forms(purpose)
        }
        mode={mode}
        setMode={setMode}
        onLocale={setLocale}
        tab={tab === 'dialog' && appearanceTab === 'menu' ? 'general' : appearanceTab}
        onTabChange={setAppearanceTab}
      />
    ) : tab === 'capture' ? (
      <CaptureFields key={purpose} {...fieldProps} purpose={purpose} project={project} />
    ) : null;
  const catalogPicker = !project && projects.data.length > 0 && (
    <label className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
      Forms from
      <Select
        value={projectChoice ? 'project:' + projectChoice : 'global'}
        onValueChange={(v) => {
          setProject(v === 'global' ? '' : v.slice(8));
          setInvitation(undefined);
        }}
      >
        <SelectTrigger aria-label="Preview catalog" className="h-8 w-auto min-w-36 text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="global">Global catalog</SelectItem>
          {projects.data.map((p) => (
            <SelectItem key={p.id} value={'project:' + p.id}>
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
  return (
    <>
      {requested != null && requested !== tab && (
        <Navigate
          replace
          to={
            project
              ? { search: fallbackParams.toString(), hash }
              : { pathname: profilesPath + '/' + id + '/forms', search, hash }
          }
        />
      )}
      <UnsavedChangesGuard
        isDirty={!!draft}
        onSave={save}
        onDiscard={discard}
        guardedSearchParams={project ? ['tab'] : undefined}
        retainsDraft={(pathname) =>
          !project &&
          matchPath(profilesPath + '/:profileId/:tab?', pathname)?.params.profileId === id
        }
      />
      <UnsavedChangesDialog
        open={!!pending}
        description="Save this shared profile before continuing, or discard your changes."
        onCancel={() => setPending(undefined)}
        onSave={save}
        onSaved={() => {
          setPending(undefined);
          pending?.();
        }}
        onDiscard={() => {
          discard();
          setPending(undefined);
          pending?.();
        }}
      />
      <div className="space-y-5">
        <ProfileHeader
          project={project}
          profile={profile}
          profiles={profiles}
          summary={summary}
          onNameChange={(name) => change({ ...profile, name })}
          busy={update.isPending}
          beforeChange={beforeChange}
        />
        {assigned !== id && (
          <p role="alert" className="text-sm text-warning">
            This project now uses a different profile. Your draft still edits {summary.name}.
          </p>
        )}
        <Usage usage={summary.usage} />
        {issues.length > 0 && (
          <div role="alert" className="text-sm text-destructive">
            {issues.map((issue) => (
              <p key={issue}>{issue}</p>
            ))}
          </div>
        )}
        <ProfileErrorMessage error={update.error} />
        {staleProfile(update.error) && (
          <Button
            variant="outline"
            onClick={async () => {
              if ((await query.refetch()).isSuccess) discard();
            }}
          >
            Reload latest and discard draft
          </Button>
        )}
        <Tabs value={tab} onValueChange={selectTab}>
          <TabsList
            className="h-auto max-w-full flex-wrap justify-start"
            aria-label="Profile settings"
          >
            {Object.entries(tabs)
              .filter(([key]) => key !== 'invitations' || config.feedback.enabled)
              .map(([key, label]) => (
                <TabsTrigger key={key} value={key} disabled={!active.length && key !== 'forms'}>
                  {label}
                </TabsTrigger>
              ))}
          </TabsList>
          <TabsContent
            value={tab}
            className="mt-5 grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]"
          >
            <div className="min-w-0 space-y-4" inert={update.isPending}>
              {tab === 'launcher' ? (
                <>
                  <LauncherList {...fieldProps} purpose={purpose} onSelect={setPurpose} />
                  {purposeFields}
                </>
              ) : showPurpose && active.length > 1 ? (
                <Tabs
                  value={purpose}
                  onValueChange={(value) => {
                    if (value === 'reports' || value === 'feedback') setPurpose(value);
                  }}
                >
                  <TabsList variant="line" aria-label="Widget purpose">
                    {active.map((p) => (
                      <TabsTrigger key={p} value={p}>
                        {purposeLabels[p]}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {active.map((p) => (
                    <TabsContent key={p} value={p} className="mt-4">
                      {p === purpose && purposeFields}
                    </TabsContent>
                  ))}
                </Tabs>
              ) : (
                <>
                  {showPurpose && <h3 className="font-medium">{purposeLabels[purpose]}</h3>}
                  {purposeFields}
                </>
              )}
              {tab === 'forms' && (
                <ProfileForms
                  {...fieldProps}
                  usage={summary.usage}
                  catalogs={catalogs.data}
                  projects={projects.data}
                  projectId={project?.id}
                />
              )}
              {tab === 'language' && (
                <SectionCard section="language">
                  <LanguageSettingsForm
                    value={config.language}
                    onChange={(language) => {
                      setLocale(undefined);
                      fieldProps.onChange({ ...config, language });
                    }}
                  />
                </SectionCard>
              )}
              {tab === 'invitations' && (
                <InvitationEditor
                  key={id}
                  categories={invitationChoices()}
                  value={config.feedback.invitations}
                  onChange={(invitations) =>
                    fieldProps.onChange({
                      ...config,
                      feedback: { ...config.feedback, invitations },
                    })
                  }
                  onPreview={(item) => setInvitation({ profileId: id, item })}
                  onResetPreview={() => setInvitation(undefined)}
                />
              )}
            </div>
            <div className="min-w-0 space-y-3 xl:sticky xl:top-0">
              <ProfilePreview
                key={[
                  id,
                  tab,
                  purpose,
                  active.join(),
                  config.launcherMode,
                  previewId,
                  invitation?.id,
                ].join('/')}
                config={config}
                purpose={purpose}
                mode={mode}
                locale={locale ?? config.language.defaultLanguage}
                initialView={initialView}
                previewColors={tab === 'launcher' && appearanceTab !== 'general'}
                catalog={catalog}
                catalogPicker={catalogPicker}
                invitation={invitation}
              />
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}
