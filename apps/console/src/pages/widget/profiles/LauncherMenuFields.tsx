import { Image, MousePointerClick, Video, type LucideIcon } from 'lucide-react';
import { CATEGORY_ICONS, type CategoryItem } from '@shared/categories';
import {
  availableCaptureItems,
  isCompactRating,
  launcherFormDisplay,
  LAUNCHER_CAPTURE_ITEMS,
  type LauncherCaptureItem,
} from '@shared/launcher-forms';
import {
  WIDGET_PURPOSES,
  type ProfileLauncher,
  type WidgetProfileConfig,
} from '@shared/widget-profiles';
import { categoryIcons } from '../../../components/categories/CategoryDialog';
import { ThemeColorPicker, type ColorMode } from '../../../components/ThemeColorPicker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import { SettingsCard } from '../../../components/ui/settings-card';
import { SettingRow, SettingRows } from '../../../components/ui/setting-row';
import { Switch } from '../../../components/ui/switch';
import { LAUNCHER_MENU_LABELS } from '../../../components/widget/launcher/constants';
import { purposeLabels } from './ProfileControls';

const captureItemIcons = { screenshot: Image, live: MousePointerClick, recording: Video };

function launcherColors(value: NonNullable<ProfileLauncher['menuColors']>) {
  return {
    lightButtonColor: value.lightButtonColor,
    lightTextColor: value.lightTextColor,
    lightButtonHoverColor: value.lightButtonHoverColor,
    lightTextHoverColor: value.lightTextHoverColor,
    darkButtonColor: value.darkButtonColor,
    darkTextColor: value.darkTextColor,
    darkButtonHoverColor: value.darkButtonHoverColor,
    darkTextHoverColor: value.darkTextHoverColor,
  };
}

function MenuIconSelect({
  label,
  value,
  onChange,
  defaultIcon: DefaultIcon,
}: {
  label: string;
  value?: CategoryItem['icon'];
  onChange: (icon?: CategoryItem['icon']) => void;
  defaultIcon: LucideIcon;
}) {
  return (
    <Select
      value={value ?? 'default'}
      onValueChange={(next) => {
        if (next) onChange(CATEGORY_ICONS.find((icon) => icon === next));
      }}
    >
      <SelectTrigger aria-label={label + ' menu icon'} className="w-36">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="default">
          <span className="flex items-center gap-2">
            <DefaultIcon className="size-4" aria-hidden /> Default
          </span>
        </SelectItem>
        {CATEGORY_ICONS.map((icon) => {
          const Icon = categoryIcons[icon];
          return (
            <SelectItem key={icon} value={icon}>
              <span className="flex items-center gap-2 capitalize">
                <Icon className="size-4" aria-hidden />
                {icon}
              </span>
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

export function LauncherMenuFields({
  config,
  value,
  onChange,
  forms,
  mode,
  setMode,
}: {
  config: WidgetProfileConfig;
  value: ProfileLauncher;
  onChange: (next: ProfileLauncher) => void;
  forms: CategoryItem[];
  mode: ColorMode;
  setMode: (mode: ColorMode) => void;
}) {
  const available = WIDGET_PURPOSES.map((purpose) => ({
    purpose,
    items: availableCaptureItems(
      forms.filter((item) => item.destination === purpose),
      config[purpose].capture
    ),
  }));
  const hidden = value.hiddenCaptureItems ?? [];
  const { menuColors, menuIcons } = value;
  const captureItems = LAUNCHER_CAPTURE_ITEMS.flatMap((id) => {
    const targets = available.filter(({ items }) => items.includes(id));
    return targets.length ? [{ id, targets }] : [];
  });
  const hasMenu =
    forms.length > 1 ||
    (value.showCaptureItems && captureItems.some(({ id }) => !hidden.includes(id)));

  function setIcon(key: string, icon?: CategoryItem['icon']) {
    const next = { ...menuIcons };
    if (icon) next[key] = icon;
    else delete next[key];
    onChange({ ...value, menuIcons: Object.keys(next).length ? next : undefined });
  }

  function showCaptureItem(id: LauncherCaptureItem, show: boolean) {
    const hiddenCaptureItems = show ? hidden.filter((item) => item !== id) : [...hidden, id];
    onChange({
      ...value,
      hiddenCaptureItems: hiddenCaptureItems.length ? hiddenCaptureItems : undefined,
    });
  }

  return (
    <div className="space-y-4">
      <SettingsCard
        title="Forms"
        description={
          !forms.length
            ? 'No selected forms are available in this catalog.'
            : !hasMenu
              ? 'With one form and no capture items, the launcher opens the form directly.'
              : 'Change the order under Forms. Icons here apply only to this menu.'
        }
      >
        <SettingRows>
          {forms.map((form) => (
            <SettingRow
              key={form.id}
              label={<span className="wrap-anywhere">{form.label}</span>}
              description={
                purposeLabels[form.destination] +
                (isCompactRating(form)
                  ? ' · Rating bubble'
                  : launcherFormDisplay(value) === 'drawer'
                    ? ' · Drawer'
                    : ' · Dialog')
              }
            >
              {hasMenu && (
                <MenuIconSelect
                  label={form.label}
                  value={typeof menuIcons?.[form.id] === 'string' ? menuIcons[form.id] : undefined}
                  defaultIcon={categoryIcons[form.icon]}
                  onChange={(icon) => setIcon(form.id, icon)}
                />
              )}
            </SettingRow>
          ))}
        </SettingRows>
        {value.visible && hasMenu && (
          <p className="mt-2 text-sm text-muted-foreground">
            Open the launcher in Live preview to try the menu.
          </p>
        )}
      </SettingsCard>
      {value.launcherStyle === 'edge' && forms.some(isCompactRating) && (
        <SettingsCard title="Quick-rate">
          <SettingRow
            label="Open the rating card from the tab"
            htmlFor="quick-rate"
            description="One tap rates. The other forms and capture items are listed below the rating."
          >
            <Switch
              id="quick-rate"
              checked={!!value.quickRate}
              onCheckedChange={(quickRate) =>
                onChange({ ...value, quickRate: quickRate || undefined })
              }
            />
          </SettingRow>
        </SettingsCard>
      )}
      <SettingsCard
        title="Capture items"
        description="Screenshot, Live annotation and Recording as menu items. Availability depends on the forms that accept media and the settings in Capture."
      >
        <SettingRows>
          <SettingRow
            label="Show in menu"
            htmlFor="show-capture-items"
            description={
              captureItems.length
                ? 'Add the capture items below the forms.'
                : 'No selected form accepts media in this catalog.'
            }
          >
            <Switch
              id="show-capture-items"
              checked={value.showCaptureItems}
              onCheckedChange={(showCaptureItems) => onChange({ ...value, showCaptureItems })}
            />
          </SettingRow>
          {value.showCaptureItems &&
            captureItems.map(({ id, targets }) => {
              const label = LAUNCHER_MENU_LABELS.en[id];
              const shown = !hidden.includes(id);
              return (
                <SettingRow
                  key={id}
                  label={label}
                  htmlFor={'show-' + id}
                  description={
                    targets.length > 1
                      ? 'Visitors choose Reports or Feedback & Ratings before capture.'
                      : purposeLabels[targets[0].purpose]
                  }
                >
                  <div className="flex items-center justify-between gap-3">
                    {shown && (
                      <MenuIconSelect
                        label={label}
                        value={menuIcons?.['@' + id]}
                        defaultIcon={captureItemIcons[id]}
                        onChange={(icon) => setIcon('@' + id, icon)}
                      />
                    )}
                    <Switch
                      id={'show-' + id}
                      aria-label={'Show ' + label.toLowerCase()}
                      checked={shown}
                      onCheckedChange={(checked) => showCaptureItem(id, checked)}
                    />
                  </div>
                </SettingRow>
              );
            })}
        </SettingRows>
      </SettingsCard>
      {hasMenu && (
        <SettingsCard title="Menu colors">
          <SettingRow
            label="Use launcher colors"
            htmlFor="use-launcher-colors"
            description="Turn off to customize the menu background, text and icons independently."
          >
            <Switch
              id="use-launcher-colors"
              checked={!value.menuColors}
              onCheckedChange={(shared) =>
                onChange({ ...value, menuColors: shared ? undefined : launcherColors(value) })
              }
            />
          </SettingRow>
          {menuColors && (
            <ThemeColorPicker
              mode={mode}
              onModeChange={setMode}
              buttonColorLabel="Menu background"
              textColorLabel="Menu text and icons"
              value={menuColors}
              onChange={(colors) =>
                onChange({ ...value, menuColors: launcherColors({ ...menuColors, ...colors }) })
              }
            />
          )}
        </SettingsCard>
      )}
    </div>
  );
}
