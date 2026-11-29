import { ExternalLink } from 'lucide-react';
import { SettingsCard } from '../../components/ui/settings-card';
import { Textarea } from '../../components/ui/textarea';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { useDraft, useSettings, useUpdateSettings } from '../../hooks/useSettings';
import { EMAIL_LEGAL_FOOTER_MAX_LENGTH } from '@shared/email-content';

const GUIDE_URL = 'https://docs.bugpin.io/configuration/server#what-to-include';

const PLACEHOLDER = [
  'Company name and legal form',
  'Street, postal code, city, country',
  'Register and registration number',
  'Managing directors',
].join('\n');

export function LegalFooter() {
  const { data: settings } = useSettings();
  const draft = useDraft(settings && { emailLegalFooter: settings.emailLegalFooter ?? '' });
  const mutation = useUpdateSettings({ successMessage: 'Legal footer saved' });

  // The SMTP card above shows the loading state for the same settings request.
  if (!draft.value) return null;

  const save = async () => {
    try {
      await mutation.mutateAsync(draft.changes);
      draft.reset();
      return true;
    } catch {
      return false;
    }
  };

  return (
    <SettingsCard
      title="Legal footer"
      description={
        <>
          Shown below every email. Add the sender details your jurisdiction requires. You are
          responsible for its content.{' '}
          <a
            href={GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            What to include
            <ExternalLink className="h-3 w-3" />
          </a>
        </>
      }
    >
      <UnsavedChangesGuard isDirty={draft.isDirty} onSave={save} onDiscard={draft.reset} />
      <Textarea
        aria-label="Legal footer"
        rows={4}
        placeholder={PLACEHOLDER}
        maxLength={EMAIL_LEGAL_FOOTER_MAX_LENGTH}
        value={draft.value.emailLegalFooter}
        onChange={(event) => draft.set('emailLegalFooter', event.target.value)}
      />
    </SettingsCard>
  );
}
