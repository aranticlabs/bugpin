import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  DATA_ATTRIBUTE_NAME_PATTERN,
  DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES,
  PAGE_MARK_LIMITS,
  type GlobalScreenshotSettings,
  type ScreenshotSettings,
} from '@shared/types';
import { cn } from '../lib/utils';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { SettingRow, SettingRows } from './ui/setting-row';
import { Switch } from './ui/switch';

const MAX_ATTRIBUTES = PAGE_MARK_LIMITS.maxSelectorAttributes;

const LIVE_ANNOTATION_DESCRIPTION =
  'Let reporters mark elements and areas on the live page. Always uses DOM capture.';

/** Copies the inherited switch value and keeps the project list empty, so it inherits too */
export function resolveLiveAnnotationSettings(
  value: ScreenshotSettings,
  globalSettings?: { screenshot: GlobalScreenshotSettings }
): ScreenshotSettings {
  return {
    enableLiveAnnotation:
      value.enableLiveAnnotation ?? globalSettings?.screenshot.enableLiveAnnotation ?? true,
    liveAnnotationSelectorAttributes: value.liveAnnotationSelectorAttributes ?? [],
  };
}

/** Returns an error message, or null when the name can be added to the list */
function validateSelectorAttribute(name: string, current: string[]): string | null {
  if (current.length >= MAX_ATTRIBUTES) {
    return `You can add up to ${MAX_ATTRIBUTES} attributes.`;
  }
  if (
    name.length > PAGE_MARK_LIMITS.maxAttributeNameLength ||
    !DATA_ATTRIBUTE_NAME_PATTERN.test(name)
  ) {
    return `Enter a data-* attribute name such as data-testid (lowercase letters, digits, "-", "_" and ".", up to ${PAGE_MARK_LIMITS.maxAttributeNameLength} characters).`;
  }
  if (current.includes(name)) return `${name} is already in the list.`;
  return null;
}

interface LiveAnnotationSettingsFormProps {
  value: ScreenshotSettings;
  onChange: (value: ScreenshotSettings) => void;
  /** Project overrides: the global values that apply while the project leaves a field unset */
  inherited?: Pick<
    GlobalScreenshotSettings,
    'enableLiveAnnotation' | 'liveAnnotationSelectorAttributes'
  >;
  disabled?: boolean;
}

export function LiveAnnotationSettingsForm({
  value,
  onChange,
  inherited,
  disabled = false,
}: LiveAnnotationSettingsFormProps) {
  const enabled = value.enableLiveAnnotation ?? inherited?.enableLiveAnnotation ?? true;
  const attributes = value.liveAnnotationSelectorAttributes ?? [];
  const fieldsDisabled = disabled || !enabled;
  const inheritedAttributes =
    inherited && attributes.length === 0 ? inherited.liveAnnotationSelectorAttributes : null;

  return (
    <SettingRows>
      <SettingRow
        label="Live annotation"
        htmlFor="enable-live-annotation"
        description={
          <>
            {LIVE_ANNOTATION_DESCRIPTION}
            <span className="mt-1 block">
              Canvas, video, and cross-origin iframe content may render blank in marked screenshots.
            </span>
          </>
        }
      >
        <Switch
          id="enable-live-annotation"
          checked={enabled}
          onCheckedChange={(checked) => onChange({ ...value, enableLiveAnnotation: checked })}
          disabled={disabled}
        />
      </SettingRow>
      <div className={cn('space-y-3 py-3', !enabled && 'section-disabled')}>
        <div className="space-y-0.5">
          <Label htmlFor="live-annotation-selector-attribute" className="text-sm font-medium">
            Preferred selector attributes
          </Label>
          <p className="text-xs text-muted-foreground">
            Test attributes the widget prefers when it builds a selector for a marked element, in
            this order. Up to {MAX_ATTRIBUTES} data-* attribute names.
          </p>
        </div>
        <SelectorAttributesInput
          value={attributes}
          onChange={(next) => onChange({ ...value, liveAnnotationSelectorAttributes: next })}
          disabled={fieldsDisabled}
        />
        {inheritedAttributes && (
          <p className="text-xs text-muted-foreground" data-testid="inherited-selector-attributes">
            {inheritedAttributes.length > 0 ? (
              <>
                Empty, so the project defaults apply:{' '}
                <span className="font-mono">{inheritedAttributes.join(', ')}</span>
              </>
            ) : (
              'Empty, so the project defaults apply. They list no attributes.'
            )}
          </p>
        )}
      </div>
    </SettingRows>
  );
}

function SelectorAttributesInput({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const name = draft.trim().toLowerCase();
    if (!name) return;
    const problem = validateSelectorAttribute(name, value);
    setError(problem);
    if (problem) return;
    onChange([...value, name]);
    setDraft('');
  };

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Preferred selector attributes">
          {value.map((name) => (
            <li key={name}>
              <Badge variant="secondary" className="gap-1 pr-1 font-mono">
                {name}
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    onChange(value.filter((item) => item !== name));
                  }}
                  disabled={disabled}
                  aria-label={`Remove ${name}`}
                  className="rounded-sm p-0.5 hover:bg-foreground/10 focus-visible:focus-ring disabled:pointer-events-none"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2 @sm:max-w-md">
        <Input
          id="live-annotation-selector-attribute"
          placeholder={DEFAULT_LIVE_ANNOTATION_SELECTOR_ATTRIBUTES[0]}
          className="font-mono"
          value={draft}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'live-annotation-selector-attribute-error' : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="secondary" onClick={add} disabled={disabled}>
          <Plus className="mr-2 size-4" />
          Add
        </Button>
      </div>
      {error && (
        <p
          id="live-annotation-selector-attribute-error"
          role="alert"
          className="text-xs text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}
