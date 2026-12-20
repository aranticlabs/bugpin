import { useState } from 'react';
import { Plus } from 'lucide-react';
import { CopySectionButton } from '../report/CopySectionButton';
import type { CategoryItem } from '@shared/categories';
import { slugifyItemId } from '@shared/item-primitives';
import { SUPPORTED_LOCALES, type LocaleCode } from '@shared/types';
import {
  DEFAULT_INVITATION_TIMING,
  isInvitationCategory,
  invitationKind,
  resolveInvitations,
  type ProjectInvitations,
  type Invitation,
  type InvitationCategory,
  type InvitationSettings,
  type InvitationTiming,
} from '@shared/widget-invitations';
import { UnsavedChangesGuard } from '../UnsavedChangesGuard';
import { SortableItemList } from '../settings/ItemEditorControls';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { SettingsCard } from '../ui/settings-card';
import { SettingRow } from '../ui/setting-row';
import { Switch } from '../ui/switch';

type InvitationChoice = InvitationCategory & Pick<CategoryItem, 'label' | 'destination'>;

function Example({ code, label }: { code: string; label: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md bg-muted p-2 text-xs">
      <code className="wrap-anywhere">{code}</code>
      <CopySectionButton label={label} getContent={() => code} />
    </div>
  );
}

const modes = { developer: 'From your site', automatic: 'Automatic' };
const intervals: [keyof InvitationTiming, string][] = [
  ['initialDays', 'First invitation'],
  ['repeatDays', 'After closing'],
  ['snoozeDays', 'Maybe later'],
  ['submittedDays', 'After submitting'],
  ['betweenDays', 'Between different invitations'],
];

function Timing({
  value,
  defaults,
  onChange,
  group = 'all',
}: {
  group?: 'delay' | 'repeat' | 'all';
  value: Partial<InvitationTiming>;
  defaults: InvitationTiming;
  onChange: (next: Partial<InvitationTiming>) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {(group === 'delay'
        ? intervals.slice(0, 1)
        : group === 'repeat'
          ? intervals.slice(1)
          : intervals
      ).map(([key, label]) => (
        <label key={key} className="space-y-1.5 text-sm">
          <span>{group === 'delay' ? 'Days after first visit' : label}</span>
          <Input
            type="number"
            min={key === 'initialDays' ? 0 : 1}
            max={3650}
            placeholder={String(defaults[key])}
            value={value[key] ?? ''}
            onChange={(event) => {
              const next = { ...value };
              if (event.target.value === '') delete next[key];
              else next[key] = event.target.valueAsNumber;
              onChange(next);
            }}
          />
        </label>
      ))}
    </div>
  );
}

function validDays(timing: Partial<InvitationTiming>) {
  return intervals.every(([key]) => {
    const n = timing[key];
    return (
      n === undefined || (Number.isInteger(n) && n >= (key === 'initialDays' ? 0 : 1) && n <= 3650)
    );
  });
}

function InvitationDialog({
  initial,
  ids,
  categories,
  defaults,
  onApply,
  onClose,
}: {
  initial?: Invitation;
  ids: string[];
  categories: InvitationChoice[];
  defaults: InvitationTiming;
  onApply: (invitation: Invitation) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Invitation>(
    initial ?? {
      id: '',
      name: '',
      question: { en: '' },
      enabled: false,
      mode: 'developer',
      categoryId: categories[0]?.id ?? '',
      maybeLater: true,
      neverAsk: true,
    }
  );
  const [locale, setLocale] = useState<LocaleCode>('de');
  const [error, setError] = useState('');
  const category = categories.find((c) => c.id === draft.categoryId);
  function patch(changes: Partial<Invitation>) {
    setDraft({ ...draft, ...changes });
    setError('');
  }
  function apply() {
    const name = draft.name.trim();
    const id = draft.id.trim() || slugifyItemId(name, ids);
    if (!name || !draft.question.en.trim())
      return setError('Enter a name and an English question.');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || (!initial && ids.includes(id)))
      return setError('Choose a unique ID using letters, numbers, underscores or hyphens.');
    if (draft.enabled && !invitationKind(draft, categories))
      return setError('Choose an eligible public category.');
    if (!validDays(draft.timing ?? {})) return setError('Check the number of days in Timing.');
    onApply({ ...draft, id, name });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit invitation' : 'Add invitation'}</DialogTitle>
          <DialogDescription>
            Visitors see the question. The name helps your team identify the invitation.
          </DialogDescription>
        </DialogHeader>
        <DialogBody contentClassName="space-y-4 py-1">
          <Label className="grid gap-2">
            Name
            <Input
              value={draft.name}
              maxLength={100}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Label>
          <div className="space-y-2">
            <Label htmlFor="invitation-question">Question</Label>
            <div className="flex gap-2">
              <Input
                id="invitation-question"
                maxLength={300}
                value={draft.question.en}
                placeholder="How was checkout?"
                onChange={(e) => patch({ question: { ...draft.question, en: e.target.value } })}
              />
            </div>
          </div>
          <details className="space-y-3">
            <summary className="cursor-pointer text-sm font-medium">
              Translations and invitation ID
            </summary>
            <div className="flex gap-2">
              <Select value={locale} onValueChange={(v) => setLocale(v as LocaleCode)}>
                <SelectTrigger aria-label="Question language">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUPPORTED_LOCALES.filter((code) => code !== 'en').map((code) => (
                    <SelectItem key={code} value={code}>
                      {code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                aria-label="Translated question"
                maxLength={300}
                value={draft.question[locale] ?? ''}
                placeholder={draft.question.en}
                onChange={(event) => {
                  const question = { ...draft.question, [locale]: event.target.value };
                  if (!event.target.value.trim()) delete question[locale];
                  patch({ question });
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Visitors see the English question when a translation is missing.
            </p>
            <Label className="grid gap-2">
              Invitation ID
              <Input
                className="font-mono"
                disabled={!!initial}
                placeholder={slugifyItemId(draft.name, ids)}
                value={draft.id}
                maxLength={64}
                onChange={(e) => patch({ id: e.target.value })}
              />
            </Label>
            <p className="text-xs text-muted-foreground">
              Leave blank to generate an ID from the name. The ID stays the same for code and
              analytics.
            </p>
          </details>
          <SettingRow label="Public category">
            <Select
              value={category?.id ?? ''}
              onValueChange={(categoryId) =>
                patch({
                  categoryId,
                  mode:
                    categories.find((item) => item.id === categoryId)?.preset === 'rating'
                      ? draft.mode
                      : 'developer',
                })
              }
            >
              <SelectTrigger aria-label="Public category">
                <SelectValue placeholder="Choose a category" />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          {category?.destination === 'reports' && (
            <p role="status" className="text-sm">
              Submissions will enter Reports and start the project workflow.
            </p>
          )}
          <SettingRow label="Enabled" htmlFor="invitation-enabled">
            <Switch
              id="invitation-enabled"
              checked={draft.enabled}
              onCheckedChange={(enabled) => patch({ enabled })}
            />
          </SettingRow>
          {category?.preset === 'rating' ? (
            <SettingRow
              label="Activation"
              description="Automatic requests appear beside the launcher. Your site can also trigger them."
            >
              <Select
                value={draft.mode}
                onValueChange={(value) => patch({ mode: value as Invitation['mode'] })}
              >
                <SelectTrigger aria-label="Activation">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(modes).map(([mode, label]) => (
                    <SelectItem value={mode} key={mode}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
          ) : (
            category && (
              <p className="text-sm text-muted-foreground">
                Written feedback invitations need a call from your site. After applying, open
                “Trigger from your site” to copy the code.
              </p>
            )
          )}
          {draft.mode === 'automatic' && (
            <>
              <Timing
                group="delay"
                value={draft.timing ?? {}}
                defaults={defaults}
                onChange={(timing) => patch({ timing })}
              />
              <p className="text-xs text-muted-foreground">
                Use 0 for the first visit or leave blank to use the default ({defaults.initialDays}{' '}
                days).
              </p>
            </>
          )}
          <details className="space-y-2">
            <summary className="cursor-pointer text-sm font-medium">
              Visitor options and timing
            </summary>
            <SettingRow label="Offer “Maybe later”" htmlFor="invitation-later">
              <Switch
                id="invitation-later"
                checked={draft.maybeLater}
                onCheckedChange={(maybeLater) => patch({ maybeLater })}
              />
            </SettingRow>
            <SettingRow label="Offer “Don’t ask again”" htmlFor="invitation-never">
              <Switch
                id="invitation-never"
                checked={draft.neverAsk}
                onCheckedChange={(neverAsk) => patch({ neverAsk })}
              />
            </SettingRow>

            <p className="my-2 text-xs text-muted-foreground">
              All intervals are in days. Leave a field empty to follow the defaults.
            </p>
            <Timing
              group="repeat"
              value={draft.timing ?? {}}
              defaults={defaults}
              onChange={(timing) => patch({ timing })}
            />
          </details>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={apply}>Apply</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function InvitationEditor({
  global,
  project,
  categories,
  onPreview,
  onResetPreview,
  onSave,
}: {
  global: InvitationSettings;
  project?: ProjectInvitations;
  categories: InvitationChoice[];
  onPreview?: (invitation: Invitation) => void;
  onResetPreview?: () => void;
  onSave: (settings: ProjectInvitations | InvitationSettings) => Promise<void>;
}) {
  const [draft, setLayer] = useState<ProjectInvitations>();
  function setDraft(next?: ProjectInvitations) {
    onResetPreview?.();
    setLayer(next);
  }
  const [projectSuffix] = useState(() =>
    project ? crypto.getRandomValues(new Uint32Array(1))[0].toString(16) : ''
  );
  const [editor, setEditor] = useState<{ initial?: Invitation }>();
  const layer: ProjectInvitations = draft ?? project ?? global;
  const timing = layer.timing ?? {};
  const effective = project
    ? resolveInvitations(global, layer)
    : { timing: { ...DEFAULT_INVITATION_TIMING, ...timing }, invitations: layer.invitations };
  const choices = categories.filter(isInvitationCategory);
  function update(invitation: Invitation) {
    const invitations = layer.invitations.some((p) => p.id === invitation.id)
      ? layer.invitations.map((p) => (p.id === invitation.id ? invitation : p))
      : [...layer.invitations, invitation];
    setDraft({ ...layer, invitations });
    setEditor(undefined);
  }
  const valid = validDays(timing);
  const rating = choices.find((c) => c.preset === 'rating');
  const ids = effective.invitations.map((p) => p.id);
  const full = layer.invitations.length >= 50;
  const sample: Invitation | undefined = rating
    ? {
        id: slugifyItemId('product-rating-' + projectSuffix, ids),
        categoryId: rating.id,
        enabled: true,
        mode: 'automatic',
        name: 'Product rating',
        question: { en: 'How would you rate your experience?' },
        maybeLater: true,
        neverAsk: true,
      }
    : undefined;
  const automatic = effective.invitations.find(
    (p) =>
      p.mode === 'automatic' && choices.some((c) => c.id === p.categoryId && c.preset === 'rating')
  );
  const quickRating = automatic ?? sample;
  const showQuickRating =
    quickRating && (!automatic || effective.invitations.length === 1) && !full;
  const delay = quickRating?.timing?.initialDays ?? effective.timing.initialDays;
  return (
    <div className="max-w-4xl space-y-4">
      <UnsavedChangesGuard
        isDirty={!!draft}
        onDiscard={() => setDraft(undefined)}
        onSave={async () => {
          if (!valid) return false;
          await onSave(project ? layer : effective);
          setDraft(undefined);
          return true;
        }}
      />
      <SettingsCard
        title="Ask visitors directly"
        badge={<Badge variant="outline">Optional</Badge>}
        description={
          choices.length
            ? 'Visitors can already use the launcher. Invitations let you ask first.'
            : 'Turn on a form above to ask from your site. Ratings can also appear automatically.'
        }
        contentClassName="space-y-4"
      >
        {full && (
          <p className="text-sm">
            You have reached the limit of 50 invitations. Remove one to add another.
          </p>
        )}
        {showQuickRating && (
          <div className="space-y-2">
            <SettingRow
              label="Ask for a rating automatically"
              htmlFor="automatic-rating"
              description={
                delay === 0
                  ? 'Show a question beside the launcher on the first visit.'
                  : `Show a question beside the launcher ${delay} ${delay === 1 ? 'day' : 'days'} after the first visit.`
              }
            >
              <Switch
                id="automatic-rating"
                checked={!!automatic?.enabled}
                onCheckedChange={(enabled) => update({ ...quickRating, enabled })}
              />
            </SettingRow>
            {onPreview && (
              <Button variant="outline" size="sm" onClick={() => onPreview(quickRating)}>
                Preview now
              </Button>
            )}
          </div>
        )}
        {effective.invitations.length > 1 && (
          <p className="text-sm text-muted-foreground">
            Drag invitations to set priority. The first eligible automatic rating appears beside the
            launcher.
          </p>
        )}
        {!!effective.invitations.length && (
          <SortableItemList
            items={effective.invitations.map((p) => ({ id: p.id, label: p.name, invitation: p }))}
            readOnly={false}
            onReorder={(entries) =>
              setDraft(
                project
                  ? { ...layer, order: entries.map((e) => e.id) }
                  : { ...layer, invitations: entries.map((e) => e.invitation) }
              )
            }
          >
            {({ invitation: p }) => {
              const inherited = project && global.invitations.some((item) => item.id === p.id);
              const custom = layer.invitations.some((item) => item.id === p.id);
              const category = choices.find((c) => c.id === p.categoryId);
              const days = p.timing?.initialDays ?? effective.timing.initialDays;
              const canOverride = !full || custom;
              return (
                <>
                  <div className="min-w-0 space-y-1 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="wrap-anywhere">{p.name}</strong>
                      <Badge variant="outline">
                        {!p.enabled
                          ? modes[p.mode] + ' · Off'
                          : !invitationKind(p, choices)
                            ? 'Unavailable'
                            : modes[p.mode]}
                      </Badge>
                      {project && (
                        <span className="text-xs text-muted-foreground">
                          {inherited ? (custom ? 'Overridden' : 'Inherited') : 'Project only'}
                        </span>
                      )}
                    </div>
                    <div className="text-muted-foreground">
                      {category?.label ??
                        'Form unavailable. Turn it on above or choose a different form.'}
                      {category?.destination === 'reports' ? ' · Enters Reports' : ''}
                    </div>
                    <p className="wrap-anywhere">{p.question.en}</p>
                    {category && p.mode === 'automatic' && !showQuickRating && (
                      <p className="text-xs text-muted-foreground">
                        {days === 0
                          ? 'On the first visit'
                          : `After ${days} ${days === 1 ? 'day' : 'days'}`}{' '}
                        beside the launcher
                      </p>
                    )}
                    {category && onPreview && !(showQuickRating && automatic === p) && (
                      <Button
                        size="sm"
                        variant="link"
                        className="px-0"
                        onClick={() => onPreview(p)}
                      >
                        Preview now
                      </Button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {!inherited && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${p.name}`}
                        onClick={() =>
                          setDraft({
                            ...layer,
                            invitations: layer.invitations.filter((item) => item.id !== p.id),
                            ...(layer.order && { order: layer.order.filter((id) => id !== p.id) }),
                          })
                        }
                      >
                        Remove
                      </Button>
                    )}
                    {inherited && custom && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setDraft({
                            ...layer,
                            invitations: layer.invitations.filter((item) => item.id !== p.id),
                          })
                        }
                      >
                        Revert
                      </Button>
                    )}
                    {canOverride && (
                      <>
                        {!(showQuickRating && automatic === p) && (
                          <Switch
                            aria-label={`Enable ${p.name}`}
                            checked={p.enabled}
                            disabled={
                              !p.enabled && !invitationKind({ ...p, enabled: true }, choices)
                            }
                            onCheckedChange={(enabled) => update({ ...p, enabled })}
                          />
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEditor({ initial: p })}
                        >
                          Edit
                        </Button>
                      </>
                    )}
                  </div>
                </>
              );
            }}
          </SortableItemList>
        )}
        {project && layer.order && (
          <Button
            className="mt-3"
            variant="outline"
            size="sm"
            onClick={() => setDraft({ ...layer, order: undefined })}
          >
            Use global order
          </Button>
        )}
        {!!choices.length && (
          <>
            {!full && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="max-w-sm text-sm text-muted-foreground">
                  Ask after an action on your site using JavaScript.
                </p>
                <Button variant="outline" size="sm" onClick={() => setEditor({})}>
                  <Plus />
                  Add invitation
                </Button>
              </div>
            )}
            <details className="space-y-3 text-sm">
              <summary className="cursor-pointer font-medium">Trigger from your site</summary>
              {effective.invitations.map((p) => {
                const category = choices.find((c) => c.id === p.categoryId);
                if (!category) return null;
                const method =
                  category.preset === 'rating' ? 'showRatingInvitation' : 'showFeedbackInvitation';
                return (
                  <div key={p.id} className="space-y-1">
                    <p>
                      {p.name}
                      {!p.enabled && ' · Enable and save before calling'}
                    </p>
                    <Example
                      label={p.name + ' invitation'}
                      code={`BugPin.${method}({ id: ${JSON.stringify(p.id)} })`}
                    />
                  </div>
                );
              })}
              <p>
                To open a form directly from a link or button, use its category ID. No invitation is
                needed.
              </p>
              {choices.map((c) => (
                <Example
                  key={c.id}
                  label={c.label + ' form'}
                  code={`BugPin.open({ category: ${JSON.stringify(c.id)} })`}
                />
              ))}
            </details>
          </>
        )}
        {(!!choices.length || !!effective.invitations.length || !valid) && (
          <details className="space-y-3">
            <summary className="cursor-pointer text-sm font-medium">
              Default invitation timing in days
            </summary>
            <p className="text-xs text-muted-foreground">
              {project
                ? 'Leave fields empty to inherit global timing.'
                : 'The first invitation can appear immediately. Other intervals start at one day.'}
            </p>

            <Timing
              value={timing}
              defaults={project ? global.timing : DEFAULT_INVITATION_TIMING}
              onChange={(next) => setDraft({ ...layer, timing: next })}
            />
          </details>
        )}
        {!valid && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Use whole days up to 3,650. Only the first delay can be zero.
          </p>
        )}
      </SettingsCard>
      {editor && (
        <InvitationDialog
          initial={editor.initial}
          ids={ids}
          categories={choices}
          defaults={effective.timing}
          onApply={update}
          onClose={() => setEditor(undefined)}
        />
      )}
    </div>
  );
}
