import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { localizeCategory, type CategoryItem } from '@shared/categories';
import { categoryFormText } from '@shared/category-form-text';
import { fieldRule } from '@shared/category-submission';
import type { chooseInvitation } from '@shared/widget-invitations';
import type { Rating } from '@shared/ratings';
import type { WidgetConfig } from '../config';
import type { SubmitReportInput } from '../api/submit';
import { createSubmissionId } from '../api/submit-form';
import { categoryInput, openInvitation, validateFields } from '../lib/category-form';
import { t } from '../i18n';
import { useLocale } from '../hooks/use-locale';
import { StarRating } from './StarRating';
import { InvitationPanel } from './InvitationPanel';
import { Button, Input, Label, Textarea } from './ui';
import type { FormData } from './WidgetDialog';

interface Props {
  config: WidgetConfig;
  category: CategoryItem;
  selection: ReturnType<typeof chooseInvitation>;
  dismiss: (action: 'later' | 'close' | 'never') => void;
  interact: () => void;
  onRate: () => void;
  focusLauncher: () => void;
  submitting: boolean;
  send: (input: SubmitReportInput, rating: Rating) => Promise<void>;
  footer?: ComponentChildren;
}

export function InvitationCard({
  config,
  category,
  selection,
  dismiss,
  focusLauncher,
  submitting,
  send,
  interact,
  onRate,
  footer,
}: Props) {
  const locale = useLocale();
  const text = categoryFormText[locale];
  const attribution = selection?.attribution;
  const [form, setForm] = useState<Partial<FormData>>({
    reporterName: config.reporterName,
    reporterEmail: config.reporterEmail,
  });
  const [errors, setErrors] = useState<ReturnType<typeof validateFields>>({});
  const [error, setError] = useState('');
  const submissionId = useRef<string>();
  const complex =
    category.fields.media !== 'hidden' ||
    category.fields.priority !== 'hidden' ||
    category.fields.title !== 'hidden';

  function open(rating?: Rating) {
    if (attribution) openInvitation(category.id, attribution, rating);
  }

  async function submit() {
    if (!form.rating || submitting) return;
    const invalid = validateFields(category, form, false);
    setErrors(invalid);
    if (Object.keys(invalid).length) return;
    setError('');
    try {
      const data = categoryInput(config, category, form, attribution);
      submissionId.current ??= createSubmissionId();
      await send({ ...data, submissionId: submissionId.current }, form.rating);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('toast.error.submit'));
    }
  }

  return (
    <InvitationPanel
      invitation={selection?.invitation}
      question={attribution?.invitationQuestion ?? localizeCategory(category, locale).label}
      submitting={submitting}
      onInteract={interact}
      onDismiss={dismiss}
      focusLauncher={focusLauncher}
      onFeedback={selection?.kind === 'feedback' ? () => open() : undefined}
      footer={footer}
    >
      <div class="grid gap-3">
        <StarRating
          label={text.rating}
          starLabel={(value) => text.stars.replace('{count}', String(value))}
          required
          disabled={submitting}
          value={form.rating}
          onChange={(rating) => {
            interact();
            if (complex) open(rating);
            else {
              onRate();
              setForm({ ...form, rating });
            }
          }}
        />
        {form.rating && (
          <>
            {(['description', 'name', 'email'] as const).map((field) => {
              const rule = fieldRule(category, field);
              if (rule === 'hidden') return null;
              const key =
                field === 'name'
                  ? 'reporterName'
                  : field === 'email'
                    ? 'reporterEmail'
                    : 'description';
              const id = 'bugpin-invitation-' + field;
              const props = {
                id,
                disabled: submitting,
                value: form[key] ?? '',
                error: !!errors[key],
                'aria-required': rule === 'required',
                'aria-describedby': errors[key] ? id + '-error' : undefined,
                onInput: (e: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => {
                  setForm({ ...form, [key]: e.currentTarget.value });
                  setErrors({ ...errors, [key]: undefined });
                },
              };
              return (
                <div key={field} class="grid gap-1">
                  <Label for={id} required={rule === 'required'}>
                    {field === 'description' ? text.comment : text[field]}
                  </Label>
                  {field === 'description' ? (
                    <Textarea {...props} placeholder={text.rate} />
                  ) : (
                    <Input {...props} type={field === 'email' ? 'email' : 'text'} />
                  )}
                  {errors[key] && (
                    <span role="alert" id={id + '-error'} class="text-destructive text-xs">
                      {errors[key]}
                    </span>
                  )}
                </div>
              );
            })}
            {error && (
              <p role="alert" class="text-destructive text-sm">
                {error}
              </p>
            )}
            <Button disabled={submitting} onClick={submit}>
              {text.sendRating}
            </Button>
          </>
        )}
      </div>
    </InvitationPanel>
  );
}
