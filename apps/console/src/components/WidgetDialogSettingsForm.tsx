import { dialogControls } from '@shared/dialog-controls';
import { CategoryIcon } from './categories/CategoryDialog';
import { StarRating } from '@shared-ui/components/StarRating';
import { localizeCategory, type CategoryItem } from '@shared/categories';
import { categoryFormText } from '@shared/category-form-text';
import { fieldRule } from '@shared/category-submission';
import type { Rating } from '@shared/ratings';
import type { LocaleCode } from '@shared/types';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { FileText, Image as ImageIcon, Video, X } from 'lucide-react';
import { ThemeColorPicker, type ColorMode } from './ThemeColorPicker';
import type { ProfileDialogContent } from '@shared/widget-profiles';
import type { DialogTextKey, DialogContentPreview } from './WidgetDialogContentForm';
import type { ThemeColors } from '@shared/types';
import { cn } from '../lib/utils';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

interface WidgetDialogSettingsFormProps {
  value: ThemeColors;
  onChange: (value: ThemeColors) => void;
  disabled?: boolean;
  colorMode?: ColorMode;
  onColorModeChange?: (mode: ColorMode) => void;
}

const WIDGET_THEME_TOKENS = {
  light: { border: '#e5e5e5', mutedForeground: '#737373', destructive: '#ef4444' },
  dark: { border: '#262626', mutedForeground: '#a3a3a3', destructive: '#ef4444' },
} as const;

function PreviewField({
  label,
  required,
  asLabel = true,
  children,
}: {
  label: string;
  required?: boolean;
  asLabel?: boolean;
  children: ReactNode;
}) {
  const Wrapper = asLabel ? 'label' : 'div';
  return (
    <Wrapper className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-[var(--wp-foreground)]">
        {label}
        {required && <span className="ml-0.5 text-(--wp-destructive)">*</span>}
      </span>
      {children}
    </Wrapper>
  );
}

// Mirrors the widget's form control styles, including its border and ring color mixes.
const PREVIEW_INPUT_CLASS =
  'w-full rounded-[4px] border border-[var(--wp-control-border)] bg-[var(--wp-input)] px-3 py-2 text-sm text-[var(--wp-foreground)] transition-colors placeholder:text-[var(--wp-muted-foreground)] focus:border-[var(--wp-ring)] focus:outline-none focus:ring-2 focus:ring-[color-mix(in_srgb,var(--wp-ring)_20%,transparent)]';

const PREVIEW_TABS = [
  { id: 'details', label: 'dialog.tabs.details', icon: FileText },
  { id: 'screenshots', label: 'dialog.tabs.media', icon: ImageIcon },
  { id: 'recordings', label: 'dialog.tabs.recording', icon: Video },
] as const;

export function WidgetDialogPreview({
  forms,
  initialCategoryId,
  recording = true,
  customTexts,
  locale = 'en',
  colors,
  mode,
  content,
  surface,
  className,
  onClose,
}: {
  surface?: 'left' | 'right' | 'sheet';
  className?: string;
  onClose?: () => void;
  colors: ThemeColors;
  mode: 'light' | 'dark';
  content: DialogContentPreview;
  forms: CategoryItem[];
  initialCategoryId?: string;
  recording?: boolean;
  customTexts?: ProfileDialogContent;
  locale?: LocaleCode;
}) {
  const [activeTab, setActiveTab] = useState<(typeof PREVIEW_TABS)[number]['id']>('details');
  const [chosen, setChosen] = useState<string | undefined>(initialCategoryId);
  const [score, setScore] = useState<Rating>();
  const options = forms.map((item) => localizeCategory(item, locale));
  const category = options.length === 1 ? options[0] : options.find((item) => item.id === chosen);
  const feedbackOverride = (key: DialogTextKey) =>
    category?.destination === 'feedback' &&
    (customTexts?.[key]?.[locale] || customTexts?.[key]?.en);
  const preset = category?.preset ?? 'bug-report';
  const text = categoryFormText[locale];
  const controls = dialogControls[locale];
  const rule = (field: Parameters<typeof fieldRule>[1]) => fieldRule(category, field);
  const bug = preset === 'bug-report';
  const feedback = preset === 'feedback';
  const rating = preset === 'rating';
  const feature = preset === 'feature-request';
  const dark = mode === 'dark';
  const tokens = WIDGET_THEME_TOKENS[mode];
  const style = {
    '--wp-background': dark ? colors.darkBackgroundColor : colors.lightBackgroundColor,
    '--wp-muted': dark ? colors.darkSecondaryColor : colors.lightSecondaryColor,
    '--wp-input': dark ? colors.darkInputColor : colors.lightInputColor,
    '--wp-foreground': dark ? colors.darkForegroundColor : colors.lightForegroundColor,
    '--wp-border': tokens.border,
    '--wp-control-border': `color-mix(in srgb, var(--wp-foreground) ${dark ? 12 : 11}%, var(--wp-background))`,
    '--wp-ring': `color-mix(in srgb, var(--wp-foreground) ${dark ? 84 : 38}%, var(--wp-background))`,
    colorScheme: mode,
    '--wp-muted-foreground': tokens.mutedForeground,
    '--wp-destructive': tokens.destructive,
    '--wp-primary': dark ? colors.darkButtonColor : colors.lightButtonColor,
    '--wp-primary-foreground': dark ? colors.darkTextColor : colors.lightTextColor,
    '--wp-primary-hover': dark ? colors.darkButtonHoverColor : colors.lightButtonHoverColor,
    '--wp-primary-hover-foreground': dark ? colors.darkTextHoverColor : colors.lightTextHoverColor,
    '--wp-secondary-button': dark
      ? colors.darkSecondaryButtonColor
      : colors.lightSecondaryButtonColor,
    '--wp-secondary-button-foreground': dark
      ? colors.darkSecondaryButtonTextColor
      : colors.lightSecondaryButtonTextColor,
    '--wp-secondary-button-hover': dark
      ? colors.darkSecondaryButtonHoverColor
      : colors.lightSecondaryButtonHoverColor,
    '--wp-secondary-button-hover-foreground': dark
      ? colors.darkSecondaryButtonTextHoverColor
      : colors.lightSecondaryButtonTextHoverColor,
    '--wp-tab-bar': dark ? colors.darkTabBarColor : colors.lightTabBarColor,
    '--wp-active-tab': dark ? colors.darkActiveTabColor : colors.lightActiveTabColor,
    '--wp-active-tab-foreground': dark
      ? colors.darkActiveTabTextColor
      : colors.lightActiveTabTextColor,
    '--wp-tab-foreground': dark ? colors.darkTabTextColor : colors.lightTabTextColor,
    '--wp-tab-hover-foreground': dark
      ? colors.darkTabTextHoverColor
      : colors.lightTabTextHoverColor,
  } as CSSProperties;

  return (
    <div
      aria-label="Dialog preview"
      style={style}
      className={cn(
        'overflow-hidden border-[var(--wp-border)] bg-[var(--wp-background)] text-[var(--wp-foreground)] shadow-lg',
        surface === 'sheet'
          ? 'max-h-[92%] w-full overflow-y-auto rounded-t-lg border-t'
          : surface
            ? [
                'h-full w-[min(560px,calc(100%-44px))] shrink-0 overflow-y-auto',
                surface === 'left' ? 'border-r' : 'border-l',
              ]
            : 'rounded border',
        className
      )}
    >
      {options.length > 1 && !category ? (
        <div className="flex flex-col gap-2 p-6">
          <h3 className="mb-2 text-xl font-semibold">{text.choose}</h3>
          {options.map((item) => (
            <button
              type="button"
              className="flex items-start gap-3 rounded border border-[var(--wp-border)] p-3 text-left hover:bg-[var(--wp-muted)]"
              key={item.id}
              onClick={() => {
                setChosen(item.id);
                setScore(undefined);
                setActiveTab('details');
              }}
            >
              <CategoryIcon item={item} />
              <span className="min-w-0 break-words">
                <span className="block font-medium">{item.label}</span>
                <span className="block text-sm text-[var(--wp-muted-foreground)]">
                  {item.description}
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between border-b border-[var(--wp-border)] p-6">
            <span className="text-xl font-semibold">
              {!feedbackOverride('title') && category && (!bug || category.id !== 'bug-report')
                ? category.label
                : content.title}
            </span>
            {options.length > 1 && (
              <button
                type="button"
                className="text-sm underline"
                onClick={() => setChosen(undefined)}
              >
                {text.change}
              </button>
            )}
            {onClose ? (
              <button
                type="button"
                aria-hidden="true"
                tabIndex={-1}
                className="cursor-pointer rounded-md p-1 hover:bg-[var(--wp-muted)] focus-visible:focus-ring"
                onClick={onClose}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            ) : (
              <X className="h-5 w-5" aria-hidden="true" />
            )}
          </div>

          {rule('media') !== 'hidden' && (
            <div className="px-4 pt-4">
              <div
                role="tablist"
                className="inline-flex max-w-full flex-wrap gap-1 rounded bg-[var(--wp-tab-bar)] p-1"
              >
                {PREVIEW_TABS.filter((tab) => recording || tab.id !== 'recordings').map(
                  ({ id, label, icon: Icon }) => {
                    const active = id === activeTab;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveTab(id)}
                        className={cn(
                          'flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                          active
                            ? 'bg-[var(--wp-active-tab)] text-[var(--wp-active-tab-foreground)] shadow-sm'
                            : 'text-[var(--wp-tab-foreground)] hover:text-[var(--wp-tab-hover-foreground)]'
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {controls[label]}
                      </button>
                    );
                  }
                )}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-4 p-6">
            {rule('rating') !== 'hidden' && (
              <StarRating
                value={score}
                onChange={setScore}
                label={text.rating}
                starLabel={(value) => text.stars.replace('{count}', String(value))}
                required={rule('rating') === 'required'}
                clearLabel={text.clear}
              />
            )}
            {rule('title') !== 'hidden' && (
              <PreviewField
                label={controls['dialog.fields.title.label']}
                required={rule('title') === 'required'}
              >
                <input
                  type="text"
                  placeholder={
                    bug || feedbackOverride('titlePlaceholder')
                      ? content.titlePlaceholder
                      : feature
                        ? text.request
                        : text.subject
                  }
                  className={cn(PREVIEW_INPUT_CLASS, 'h-10')}
                />
              </PreviewField>
            )}
            {rule('description') !== 'hidden' && (
              <PreviewField
                label={
                  rating
                    ? text.comment
                    : feedback
                      ? text.message
                      : controls['dialog.fields.description.label']
                }
                required={rule('description') === 'required'}
              >
                <textarea
                  placeholder={
                    bug || feedbackOverride('descriptionPlaceholder')
                      ? content.descriptionPlaceholder
                      : feature
                        ? text.requestDetails
                        : feedback
                          ? text.giveFeedback
                          : rating
                            ? text.rate
                            : text.details
                  }
                  className={cn(PREVIEW_INPUT_CLASS, 'min-h-20 resize-y')}
                />
              </PreviewField>
            )}
            {rule('priority') !== 'hidden' &&
              (content.showPriority || rule('priority') === 'required') && (
                <PreviewField
                  label={controls['dialog.fields.priority.label']}
                  required={rule('priority') === 'required'}
                  asLabel={false}
                >
                  <Select defaultValue="medium">
                    <SelectTrigger
                      aria-label={controls['dialog.fields.priority.label']}
                      className={cn(PREVIEW_INPUT_CLASS, 'h-10 cursor-pointer shadow-none')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    {/* The list renders in a portal, so it needs the preview colors applied directly. */}
                    <SelectContent
                      style={style}
                      className="rounded-[6px] border-[var(--wp-control-border)] bg-[var(--wp-background)] text-[var(--wp-foreground)]"
                    >
                      {(['highest', 'high', 'medium', 'low', 'lowest'] as const).map((priority) => (
                        <SelectItem
                          key={priority}
                          value={priority}
                          className="cursor-pointer rounded-[4px] focus:bg-[color-mix(in_srgb,var(--wp-foreground)_8%,transparent)]"
                        >
                          {controls[`dialog.priority.${priority}`]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </PreviewField>
              )}
            {category &&
              (['name', 'email'] as const).map(
                (field) =>
                  rule(field) !== 'hidden' && (
                    <PreviewField
                      key={field}
                      label={text[field]}
                      required={rule(field) === 'required'}
                    >
                      <input
                        type={field === 'email' ? 'email' : 'text'}
                        className={PREVIEW_INPUT_CLASS}
                      />
                    </PreviewField>
                  )
              )}
            {rule('media') === 'required' && <span className="text-sm">{text.mediaRequired}</span>}
          </div>

          <div className="flex gap-3 border-t border-[var(--wp-border)] bg-[var(--wp-muted)] p-6">
            {onClose ? (
              <button
                type="button"
                className={
                  'flex h-10 flex-1 cursor-pointer items-center justify-center rounded-md border border-[var(--wp-border)] bg-[var(--wp-secondary-button)] text-sm font-medium text-[var(--wp-secondary-button-foreground)] transition-colors hover:bg-[var(--wp-secondary-button-hover)] hover:text-[var(--wp-secondary-button-hover-foreground)] focus-visible:focus-ring'
                }
                onClick={onClose}
              >
                {controls['dialog.buttons.cancel']}
              </button>
            ) : (
              <span className="flex h-10 flex-1 cursor-default items-center justify-center rounded-md border border-[var(--wp-border)] bg-[var(--wp-secondary-button)] text-sm font-medium text-[var(--wp-secondary-button-foreground)] transition-colors hover:bg-[var(--wp-secondary-button-hover)] hover:text-[var(--wp-secondary-button-hover-foreground)]">
                {controls['dialog.buttons.cancel']}
              </span>
            )}
            <span className="flex h-10 flex-1 cursor-default items-center justify-center rounded-md bg-[var(--wp-primary)] text-sm font-medium text-[var(--wp-primary-foreground)] transition-colors hover:bg-[var(--wp-primary-hover)] hover:text-[var(--wp-primary-hover-foreground)]">
              {bug || feedbackOverride('submitButtonText')
                ? content.submitButtonText
                : rating
                  ? text.sendRating
                  : feedback
                    ? text.sendFeedback
                    : feature
                      ? text.sendRequest
                      : text.send}
            </span>
          </div>
        </>
      )}
      <div className="border-t border-[var(--wp-border)] bg-[var(--wp-background)] px-6 py-3 text-center text-xs text-[var(--wp-muted-foreground)]">
        Powered by <span className="font-medium text-[#02658D]">BugPin</span>
      </div>
    </div>
  );
}

export function WidgetDialogSettingsForm({
  value,
  onChange,
  disabled = false,
  colorMode,
  onColorModeChange,
}: WidgetDialogSettingsFormProps) {
  return (
    <ThemeColorPicker
      value={value}
      onChange={(colors) => onChange({ ...value, ...colors })}
      disabled={disabled}
      showSurfaceColors
      mode={colorMode}
      onModeChange={onColorModeChange}
    />
  );
}
