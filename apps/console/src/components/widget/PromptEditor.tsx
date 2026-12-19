import { useState } from 'react';
import { Plus } from 'lucide-react';
import { slugifyItemId } from '@shared/item-primitives';
import { SUPPORTED_LOCALES, type LocaleCode } from '@shared/types';
import {
  DEFAULT_PROMPT_TIMING,
  promptKind,
  resolvePrompts,
  type ProjectPrompts,
  type Prompt,
  type PromptCategory,
  type PromptSettings,
  type PromptTiming,
} from '@shared/prompts';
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

export interface PromptChoice extends PromptCategory {
  label: string;
  destination: string;
}

const modes = { developer: 'Developer-triggered', automatic: 'Automatic' };
const intervals: [keyof PromptTiming, string][] = [
  ['initialDays', 'First invitation'],
  ['repeatDays', 'After closing'],
  ['snoozeDays', 'Maybe later'],
  ['submittedDays', 'After submitting'],
  ['betweenDays', 'Different prompts'],
];

function Timing({
  value,
  defaults,
  onChange,
}: {
  value: Partial<PromptTiming>;
  defaults: PromptTiming;
  onChange: (next: Partial<PromptTiming>) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {intervals.map(([key, label]) => (
        <label key={key} className="space-y-1.5 text-sm">
          <span>{label}</span>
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

function validDays(timing: Partial<PromptTiming>) {
  return intervals.every(([key]) => {
    const n = timing[key];
    return (
      n === undefined || (Number.isInteger(n) && n >= (key === 'initialDays' ? 0 : 1) && n <= 3650)
    );
  });
}

function PromptDialog({
  initial,
  ids,
  categories,
  defaults,
  onApply,
  onClose,
}: {
  initial?: Prompt;
  ids: string[];
  categories: PromptChoice[];
  defaults: PromptTiming;
  onApply: (prompt: Prompt) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Prompt>(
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
  const [locale, setLocale] = useState<LocaleCode>('en');
  const [error, setError] = useState('');
  const category = categories.find((c) => c.id === draft.categoryId);
  function patch(changes: Partial<Prompt>) {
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
    if (draft.enabled && !promptKind(draft, categories))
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
          <DialogTitle>{initial ? 'Edit prompt' : 'Add prompt'}</DialogTitle>
          <DialogDescription>
            Visitors see the question. Use the ID in developer calls and analytics.
          </DialogDescription>
        </DialogHeader>
        <DialogBody contentClassName="space-y-4 py-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <Label className="grid gap-2">
              Name
              <Input
                value={draft.name}
                maxLength={100}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Label>
            <Label className="grid gap-2">
              Prompt ID
              <Input
                className="font-mono"
                disabled={!!initial}
                placeholder={slugifyItemId(draft.name, ids)}
                value={draft.id}
                maxLength={64}
                onChange={(e) => patch({ id: e.target.value })}
              />
            </Label>
          </div>
          <div className="space-y-2">
            <Label htmlFor="prompt-question">Question</Label>
            <div className="flex gap-2">
              <Select value={locale} onValueChange={(v) => setLocale(v as LocaleCode)}>
                <SelectTrigger aria-label="Question language">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUPPORTED_LOCALES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                id="prompt-question"
                maxLength={300}
                value={draft.question[locale] ?? ''}
                placeholder={locale === 'en' ? 'How was checkout?' : draft.question.en}
                onChange={(e) => {
                  const question = { ...draft.question, [locale]: e.target.value };
                  if (locale !== 'en' && !e.target.value.trim()) delete question[locale];
                  patch({ question });
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              English is required and appears when a translation is missing.
            </p>
          </div>
          <SettingRow label="Public category">
            <Select
              value={category?.id ?? ''}
              onValueChange={(categoryId) => patch({ categoryId, mode: 'developer' })}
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
          <SettingRow label="Enabled" htmlFor="prompt-enabled">
            <Switch
              id="prompt-enabled"
              checked={draft.enabled}
              onCheckedChange={(enabled) => patch({ enabled })}
            />
          </SettingRow>
          <SettingRow
            label="Activation"
            description="Automatic invitations also allow developer calls."
          >
            <Select
              value={draft.mode}
              onValueChange={(value) => patch({ mode: value as Prompt['mode'] })}
            >
              <SelectTrigger aria-label="Activation">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(modes).map(([mode, label]) => (
                  <SelectItem
                    value={mode}
                    key={mode}
                    disabled={mode === 'automatic' && category?.preset !== 'rating'}
                  >
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label="Offer Maybe later" htmlFor="prompt-later">
            <Switch
              id="prompt-later"
              checked={draft.maybeLater}
              onCheckedChange={(maybeLater) => patch({ maybeLater })}
            />
          </SettingRow>
          <SettingRow label="Offer Don’t ask again" htmlFor="prompt-never">
            <Switch
              id="prompt-never"
              checked={draft.neverAsk}
              onCheckedChange={(neverAsk) => patch({ neverAsk })}
            />
          </SettingRow>
          <details>
            <summary className="cursor-pointer text-sm font-medium">Timing in days</summary>
            <p className="my-2 text-xs text-muted-foreground">
              Leave a field empty to follow the defaults.
            </p>
            <Timing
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

export function PromptEditor({
  global,
  project,
  categories,
  onSave,
}: {
  global: PromptSettings;
  project?: ProjectPrompts;
  categories: PromptChoice[];
  onSave: (settings: ProjectPrompts | PromptSettings) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ProjectPrompts>();
  const [editor, setEditor] = useState<{ initial?: Prompt }>();
  const layer: ProjectPrompts = draft ?? project ?? global;
  const timing = layer.timing ?? {};
  const effective = project
    ? resolvePrompts(global, layer)
    : { timing: { ...DEFAULT_PROMPT_TIMING, ...timing }, prompts: layer.prompts };
  const choices = categories.filter(
    (c) => c.public && !c.archived && (c.preset === 'rating' || c.preset === 'feedback')
  );
  function update(prompt: Prompt) {
    const prompts = layer.prompts.some((p) => p.id === prompt.id)
      ? layer.prompts.map((p) => (p.id === prompt.id ? prompt : p))
      : [...layer.prompts, prompt];
    setDraft({ ...layer, prompts });
    setEditor(undefined);
  }
  const valid = validDays(timing);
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
        title="Feedback and rating prompts"
        description="Drag prompts into priority order. The first eligible automatic rating appears near the launcher."
        action={
          <Button
            size="sm"
            disabled={!choices.length || layer.prompts.length >= 50}
            onClick={() => setEditor({})}
          >
            <Plus />
            Add prompt
          </Button>
        }
      >
        {!choices.length && (
          <p className="text-sm text-muted-foreground">
            Make a Rating or Feedback category public in Report Settings to invite visitors.
          </p>
        )}
        {!effective.prompts.length && !!choices.length && (
          <p className="text-sm text-muted-foreground">
            No prompts yet. Visitors can still open the widget themselves.
          </p>
        )}
        {!!effective.prompts.length && (
          <SortableItemList
            items={effective.prompts.map((p) => ({ id: p.id, label: p.name, prompt: p }))}
            readOnly={false}
            onReorder={(entries) =>
              setDraft(
                project
                  ? { ...layer, order: entries.map((e) => e.id) }
                  : { ...layer, prompts: entries.map((e) => e.prompt) }
              )
            }
          >
            {({ prompt: p }) => {
              const inherited = project && global.prompts.some((item) => item.id === p.id);
              const custom = layer.prompts.some((item) => item.id === p.id);
              const category = choices.find((c) => c.id === p.categoryId);
              return (
                <>
                  <div className="min-w-0 space-y-1 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>{p.name}</strong>
                      <Badge variant="outline">
                        {!p.enabled
                          ? 'Disabled'
                          : !promptKind(p, choices)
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
                      <code className="font-mono text-xs">{p.id}</code> ·{' '}
                      {category?.label ?? 'Category unavailable'}
                      {category?.destination === 'reports' ? ' · Enters Reports' : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!inherited && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${p.name}`}
                        onClick={() =>
                          setDraft({
                            ...layer,
                            prompts: layer.prompts.filter((item) => item.id !== p.id),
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
                            prompts: layer.prompts.filter((item) => item.id !== p.id),
                          })
                        }
                      >
                        Revert
                      </Button>
                    )}
                    <Switch
                      aria-label={`Enable ${p.name}`}
                      checked={p.enabled}
                      disabled={!p.enabled && !promptKind({ ...p, enabled: true }, choices)}
                      onCheckedChange={(enabled) => update({ ...p, enabled })}
                    />
                    <Button variant="outline" size="sm" onClick={() => setEditor({ initial: p })}>
                      Edit
                    </Button>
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
      </SettingsCard>
      <SettingsCard
        title="Timing in days"
        description={
          project
            ? 'Leave fields empty to inherit global timing.'
            : 'The first invitation can appear immediately. Other intervals start at one day.'
        }
      >
        <Timing
          value={timing}
          defaults={project ? global.timing : DEFAULT_PROMPT_TIMING}
          onChange={(next) => setDraft({ ...layer, timing: next })}
        />
        {!valid && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Use whole days up to 3,650. Only the first delay can be zero.
          </p>
        )}
      </SettingsCard>
      {editor && (
        <PromptDialog
          initial={editor.initial}
          ids={effective.prompts.map((p) => p.id)}
          categories={choices}
          defaults={effective.timing}
          onApply={update}
          onClose={() => setEditor(undefined)}
        />
      )}
    </div>
  );
}
