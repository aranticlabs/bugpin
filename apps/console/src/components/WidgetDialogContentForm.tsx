import type { LocaleCode } from '@shared/types';
import type { CategoryItem } from '@shared/categories';
import { fieldRule } from '@shared/category-submission';
import type { ProfileDialogContent, WidgetPurpose } from '@shared/widget-profiles';
import { LocalizedTextEditor } from './i18n/LocalizedTextEditor';
import { SettingRow, SettingRows } from './ui/setting-row';
import { Switch } from './ui/switch';
import { resolveForPreview, type BuiltinTexts } from '../lib/localizedPreview';

export type DialogTextKey =
  'title' | 'titlePlaceholder' | 'descriptionPlaceholder' | 'submitButtonText';

// Copies of the widget's built-in translations, shown until a custom text is set.
const BUG_REPORT_TEXT: Record<DialogTextKey, BuiltinTexts> = {
  title: {
    en: 'Report a Bug',
    de: 'Bug melden',
    fr: 'Signaler un bug',
    nl: 'Een bug melden',
    es: 'Informar de un error',
    it: 'Segnala un bug',
    ja: 'バグを報告',
    'pt-BR': 'Relatar um problema',
    zh: '缺陷报告',
  },
  titlePlaceholder: {
    en: 'Brief description of the issue',
    de: 'Kurze Beschreibung des Problems',
    fr: 'Brève description du problème',
    nl: 'Korte beschrijving van het probleem',
    es: 'Breve descripción del problema',
    it: 'Breve descrizione del problema',
    ja: '問題の概要を簡潔に',
    'pt-BR': 'Descrição breve do problema',
    zh: '简要描述问题',
  },
  descriptionPlaceholder: {
    en: 'Steps to reproduce, expected behavior, etc.',
    de: 'Schritte zur Reproduktion, erwartetes Verhalten usw.',
    fr: 'Étapes de reproduction, comportement attendu, etc.',
    nl: 'Stappen om dit probleem te herhalen, verwacht gedrag, etc.',
    es: 'Pasos para reproducirlo, comportamiento esperado, etc.',
    it: 'Passaggi per riprodurre, comportamento atteso, ecc.',
    ja: '再現手順、期待される動作など',
    'pt-BR': 'Passos para reproduzir, comportamento esperado etc.',
    zh: '复现步骤、预期行为等',
  },
  submitButtonText: {
    en: 'Submit Report',
    de: 'Bericht senden',
    fr: 'Envoyer le rapport',
    nl: 'Rapport verzenden',
    es: 'Enviar informe',
    it: 'Invia segnalazione',
    ja: 'レポートを送信',
    'pt-BR': 'Enviar relato',
    zh: '提交缺陷报告',
  },
};

const DIALOG_TEXT_FIELDS: { key: DialogTextKey; label: string; helpText: string }[] = [
  {
    key: 'title',
    label: 'Dialog Title',
    helpText: 'Heading at the top of the dialog.',
  },
  {
    key: 'titlePlaceholder',
    label: 'Title Placeholder',
    helpText: 'Hint shown in the empty Title field.',
  },
  {
    key: 'descriptionPlaceholder',
    label: 'Description Placeholder',
    helpText: 'Hint shown in the empty Description field.',
  },
  {
    key: 'submitButtonText',
    label: 'Submit Button Text',
    helpText: 'Label of the button that submits the form.',
  },
];

export interface DialogContentPreview {
  title: string;
  titlePlaceholder: string;
  descriptionPlaceholder: string;
  submitButtonText: string;
  showPriority: boolean;
}

export function resolveDialogContentPreview(
  value: ProfileDialogContent,
  locale: LocaleCode
): DialogContentPreview {
  const text = (key: DialogTextKey) => {
    const builtin = BUG_REPORT_TEXT[key];
    const custom = value.absentTexts?.includes(key) ? null : value[key];
    return resolveForPreview(custom, builtin, locale) ?? '';
  };
  return {
    title: text('title'),
    titlePlaceholder: text('titlePlaceholder'),
    descriptionPlaceholder: text('descriptionPlaceholder'),
    submitButtonText: text('submitButtonText'),
    showPriority: value.showPriority,
  };
}

// A custom text needs its English value; the server rejects one without it.
export function dialogContentErrors(
  value: ProfileDialogContent
): Partial<Record<DialogTextKey, string>> {
  const errors: Partial<Record<DialogTextKey, string>> = {};
  for (const { key } of DIALOG_TEXT_FIELDS) {
    const text = value[key];
    if (text && !text.en.trim()) errors[key] = 'English text is required';
  }
  return errors;
}

interface WidgetDialogContentFormProps {
  purpose: WidgetPurpose;
  forms: CategoryItem[];
  value: ProfileDialogContent;
  onChange: (value: ProfileDialogContent) => void;
  disabled?: boolean;
  errors?: Partial<Record<DialogTextKey, string>>;
  onPreviewLocaleChange?: (locale: LocaleCode) => void;
}

export function WidgetDialogContentForm({
  purpose,
  forms,
  value,
  onChange,
  disabled = false,
  errors,
  onPreviewLocaleChange,
}: WidgetDialogContentFormProps) {
  const feedback = purpose === 'feedback';
  const bugForms = forms.filter((form) => form.preset === 'bug-report');
  const hasTitle = feedback || bugForms.some((form) => form.id === 'bug-report');
  const hasText = feedback || bugForms.length > 0;
  const hasPriority = forms.some((form) => fieldRule(form, 'priority') === 'optional');
  const editor = ({ key, label, helpText }: (typeof DIALOG_TEXT_FIELDS)[number]) => (
    <div key={key} className="py-3">
      <LocalizedTextEditor
        value={value[key]}
        onChange={(next) =>
          onChange({
            ...value,
            [key]: next,
            absentTexts: value.absentTexts?.filter((k) => k !== key),
          })
        }
        label={label}
        helpText={helpText}
        fallbackLabel="Use the form’s default text"
        builtInPreview={feedback ? undefined : BUG_REPORT_TEXT[key]}
        disabled={disabled}
        onActiveLocaleChange={onPreviewLocaleChange}
        error={errors?.[key]}
      />
    </div>
  );
  const submitField = DIALOG_TEXT_FIELDS.find((field) => field.key === 'submitButtonText');

  return (
    <SettingRows>
      <p className="py-3 text-sm text-muted-foreground">
        {feedback
          ? 'Each form uses its own text by default. Custom text applies to full Feedback & Ratings dialogs that show the field.'
          : hasText
            ? 'Placeholders and submit text apply to forms using the Bug Report preset. Only the original Bug Report uses the custom dialog title.'
            : 'Each selected form uses its own dialog text.'}
      </p>
      {hasText &&
        DIALOG_TEXT_FIELDS.filter(
          (field) => field !== submitField && (hasTitle || field.key !== 'title')
        ).map(editor)}
      {hasPriority && (
        <SettingRow
          label="Show Priority"
          htmlFor="dialog-show-priority"
          description="Let visitors choose a priority on forms where it is optional."
        >
          <div className="flex items-center gap-2">
            <Switch
              id="dialog-show-priority"
              checked={value.showPriority}
              onCheckedChange={(checked) => onChange({ ...value, showPriority: checked })}
              disabled={disabled}
            />
          </div>
        </SettingRow>
      )}
      {hasText && submitField && editor(submitField)}
    </SettingRows>
  );
}
