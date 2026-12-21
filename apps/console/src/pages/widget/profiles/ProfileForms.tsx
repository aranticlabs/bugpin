import { Link } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import { matchesPresetDestination, type CatalogCategory } from '@shared/categories';
import { isCompactRating } from '@shared/launcher-forms';
import {
  WIDGET_PURPOSES,
  effectiveForms,
  enabledPurposes,
  type WidgetProfileConfig,
  type WidgetPurpose,
  type WidgetProfileUsage,
} from '@shared/widget-profiles';
import type { ProjectSummary } from '@shared/types';
import type { ProfileCatalogs } from '../../../hooks/useWidgetProfiles';
import { SortableItemList } from '../../../components/settings/ItemEditorControls';
import { SettingsCard } from '../../../components/ui/settings-card';
import { Button } from '../../../components/ui/button';
import { Badge } from '../../../components/ui/badge';
import { Switch } from '../../../components/ui/switch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import { CategoryIcon } from '../../../components/categories/CategoryDialog';
import { categorySettingsPath } from '../../../lib/feedbackSettings';
import { purposeLabels } from './ProfileControls';
import { launchers } from './ProfilePreview';

export interface ProfileFieldsProps {
  config: WidgetProfileConfig;
  onChange: (config: WidgetProfileConfig) => void;
}

interface FormOption {
  id: string;
  label: string;
  description: string;
  item?: Pick<CatalogCategory, 'color' | 'icon'>;
  compact: boolean;
  origins: string[];
}

const purposeDescriptions: Record<WidgetPurpose, string> = {
  reports: 'Visitors report bugs and request features. Submissions arrive in Reports.',
  feedback: 'Visitors share opinions and star ratings. Submissions arrive in Feedback.',
};

export function formOptions(
  catalogs: ProfileCatalogs,
  projects: ProjectSummary[],
  purpose: WidgetPurpose
) {
  const options = new Map<string, FormOption>();
  const names = new Map(projects.map((p) => [p.id, p.name]));
  for (const [id, catalog] of Object.entries({ '': catalogs.global, ...catalogs.projects })) {
    for (const item of catalog.categories) {
      if (item.archived || item.destination !== purpose || !matchesPresetDestination(item))
        continue;
      const option = options.get(item.id) ?? {
        id: item.id,
        label: item.label,
        description: item.description,
        item,
        compact: isCompactRating(item),
        origins: [] as string[],
      };
      const origin = id ? (names.get(id) ?? id) : 'Global';
      option.origins.push(option.label === item.label ? origin : origin + ' (' + item.label + ')');
      options.set(item.id, option);
    }
  }
  return options;
}

function FormText({ option }: { option: FormOption }) {
  const projectOnly = option.origins.length > 0 && !option.origins.includes('Global');
  return (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      {option.item && <CategoryIcon item={option.item} />}
      <span className="min-w-0 wrap-anywhere">
        <span className="block text-sm font-medium">{option.label}</span>
        {option.description && (
          <span className="block text-xs text-muted-foreground">{option.description}</span>
        )}
        {projectOnly && (
          <span className="block text-xs text-muted-foreground">
            Only in {option.origins.join(', ')}
          </span>
        )}
      </span>
    </span>
  );
}

export function ProfileForms({
  config,
  onChange,
  catalogs,
  projects,
  usage,
  projectId,
}: {
  catalogs: ProfileCatalogs;
  projects: ProjectSummary[];
  usage: WidgetProfileUsage[];
  projectId?: string;
} & ProfileFieldsProps) {
  const active = enabledPurposes(config);
  return (
    <>
      {WIDGET_PURPOSES.map((purpose) => {
        const { enabled, forms } = config[purpose];
        const options = formOptions(catalogs, projects, purpose);
        const selected = forms.categoryIds.map(
          (id): FormOption =>
            options.get(id) ?? { id, label: id, description: '', compact: false, origins: [] }
        );
        const available = [...options.values()].filter(
          (item) => !forms.categoryIds.includes(item.id)
        );
        const availability = usage.map((u) => ({
          ...u,
          ...effectiveForms(config, catalogs.projects[u.projectId] ?? catalogs.global, purpose),
        }));
        const shared = launchers(config).find((item) => item.purposes.includes(purpose));
        const launcher = shared?.value;
        // A shared launcher lists every enabled purpose, so the other purpose's forms appear dimmed.
        const menu = (shared?.purposes ?? [purpose]).flatMap((p) =>
          config[p].forms.categoryIds.map((id) => ({
            id: p + id,
            label:
              (p === purpose ? options : formOptions(catalogs, projects, p)).get(id)?.label ?? id,
            own: p === purpose,
          }))
        );
        // The first form in the menu is the one visitors land on, so it doubles as the default.
        function change(categoryIds: string[]) {
          onChange({
            ...config,
            [purpose]: {
              ...config[purpose],
              forms: { categoryIds, defaultCategoryId: categoryIds[0] ?? null },
            },
          });
        }
        return (
          <SettingsCard
            key={purpose}
            title={purposeLabels[purpose]}
            contentClassName="space-y-3"
            description={
              enabled
                ? purposeDescriptions[purpose]
                : 'Off. The widget does not offer ' +
                  purposeLabels[purpose] +
                  '. Your settings are kept.'
            }
            action={
              <Switch
                aria-label={'Enable ' + purposeLabels[purpose]}
                checked={enabled}
                onCheckedChange={(next) =>
                  onChange({ ...config, [purpose]: { ...config[purpose], enabled: next } })
                }
              />
            }
          >
            {enabled && (
              <div className="@container">
                <div className="flex items-start gap-5">
                  <div className="min-w-0 flex-1 space-y-3">
                    <p className="text-sm font-medium">Launcher menu</p>
                    {selected.length > 0 ? (
                      <SortableItemList
                        items={selected}
                        readOnly={false}
                        onReorder={(items) => change(items.map((item) => item.id))}
                      >
                        {(option) => {
                          const missing = availability
                            .filter((target) => target.unavailableCategoryIds.includes(option.id))
                            .map((target) => target.projectName);
                          return (
                            <>
                              <div className="min-w-0 flex-1">
                                <FormText option={option} />
                                {!option.origins.length && (
                                  <p className="text-xs text-warning">
                                    Unavailable in all catalogs
                                  </p>
                                )}
                                {!!missing.length && (
                                  <p className="text-xs text-warning">
                                    Unavailable in {missing.join(', ')}
                                  </p>
                                )}
                              </div>
                              {option.compact && (
                                <Badge variant="secondary">Opens beside the launcher</Badge>
                              )}
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={'Remove ' + option.label}
                                onClick={() =>
                                  change(forms.categoryIds.filter((key) => key !== option.id))
                                }
                              >
                                <X />
                              </Button>
                            </>
                          );
                        }}
                      </SortableItemList>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Add at least one form so visitors have something to open.
                      </p>
                    )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="outline" size="sm">
                          <Plus /> Add form
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-80">
                        {available.map((option) => (
                          <DropdownMenuItem
                            key={option.id}
                            className="items-start"
                            onSelect={() => change([...forms.categoryIds, option.id])}
                          >
                            <FormText option={option} />
                          </DropdownMenuItem>
                        ))}
                        {!available.length && (
                          <p className="px-2 py-1.5 text-sm text-muted-foreground">
                            Every {purposeLabels[purpose]} form is already in the menu.
                          </p>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem asChild>
                          <Link to={categorySettingsPath(projectId)}>Create or edit forms</Link>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  {launcher && selected.length > 0 && (
                    <div
                      aria-hidden="true"
                      className="hidden w-52 shrink-0 space-y-px rounded-[15px] p-[5px] text-sm shadow-sm @2xl:block"
                      style={{
                        backgroundColor: launcher.lightButtonColor,
                        color: launcher.lightTextColor,
                      }}
                    >
                      {menu.map((entry, index) => (
                        <div
                          key={entry.id}
                          className={
                            'truncate rounded-[10px] px-3 py-2' +
                            (index === 0 ? ' bg-white/15' : '') +
                            (entry.own ? '' : ' opacity-50')
                          }
                        >
                          {entry.label}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </SettingsCard>
        );
      })}
      {active.length > 0 && (
        <Link className="text-sm underline" to={categorySettingsPath(projectId)}>
          Manage forms
        </Link>
      )}
    </>
  );
}
