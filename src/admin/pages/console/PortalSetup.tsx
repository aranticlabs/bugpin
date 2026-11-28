import { useEffect, useMemo } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Card, CardContent } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { SettingRow, SettingRows } from '../../components/ui/setting-row';
import { SettingsCard } from '../../components/ui/settings-card';
import { Spinner } from '../../components/ui/spinner';
import { Switch } from '../../components/ui/switch';
import { UnsavedChangesGuard } from '../../components/UnsavedChangesGuard';
import { useSettings, useUpdateSettings } from '../../hooks/useSettings';
import { dirtyValues } from '../../lib/dirtyValues';
import { submitForm } from '../../lib/submitForm';

function portalSetupSchema(appUrl: string) {
  return z
    .object({
      portalBaseUrl: z.string().trim().url('Please enter a valid URL').or(z.literal('')),
      portalTeamSignIn: z.boolean(),
    })
    .superRefine((values, context) => {
      if (values.portalBaseUrl && !/^https?:\/\//i.test(appUrl))
        context.addIssue({
          code: 'custom',
          path: ['portalBaseUrl'],
          message: 'A valid Application URL is required while a Portal Base URL is configured',
        });
    });
}

type PortalSetupData = z.infer<ReturnType<typeof portalSetupSchema>>;

interface PortalSetupProps {
  /** Runs when a save finds invalid fields, so they can be brought into view */
  onInvalid?: () => void;
}

export function PortalSetup({ onInvalid }: PortalSetupProps) {
  const { data: settings, isLoading } = useSettings();
  const saved = useMemo<PortalSetupData | undefined>(
    () =>
      settings && {
        portalBaseUrl: settings.portalBaseUrl || '',
        portalTeamSignIn: settings.portalTeamSignIn ?? true,
      },
    [settings]
  );
  const {
    register,
    handleSubmit,
    reset,
    resetField,
    watch,
    control,
    formState: { errors, isDirty, dirtyFields },
  } = useForm<PortalSetupData>({
    resolver: zodResolver(portalSetupSchema(settings?.appUrl ?? '')),
    defaultValues: { portalBaseUrl: '', portalTeamSignIn: true },
    // Reloaded settings replace only the fields the user has not edited.
    values: saved,
    resetOptions: { keepDirtyValues: true },
  });

  // Without a saved choice the server derives team sign-in from the Portal Base URL, so the switch
  // previews what saving the typed address will do. Flipping it saves a real choice.
  const portalBaseUrl = watch('portalBaseUrl');
  const teamSignInFollowsDefault = settings !== undefined && !settings.portalTeamSignInSaved;
  const teamSignInEdited = Boolean(dirtyFields.portalTeamSignIn);
  useEffect(() => {
    if (!teamSignInFollowsDefault || teamSignInEdited) return;
    resetField('portalTeamSignIn', { defaultValue: !portalBaseUrl.trim() });
  }, [teamSignInFollowsDefault, teamSignInEdited, portalBaseUrl, resetField]);

  const mutation = useUpdateSettings({ successMessage: 'Portal setup saved' });

  // Saved values become the new baseline at once, so the save bar closes without waiting for the
  // settings to reload.
  const saveForm = async (data: PortalSetupData) => {
    await mutation.mutateAsync(dirtyValues(data, dirtyFields));
    reset(data);
  };

  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-12">
          <Spinner className="mx-auto text-primary" />
        </CardContent>
      </Card>
    );
  }

  return (
    <SettingsCard title="Portal setup" description="Where the Reporter Portal is reached.">
      <UnsavedChangesGuard
        isDirty={isDirty}
        onSave={() =>
          submitForm(handleSubmit, saveForm)
            .then((valid) => {
              if (!valid) onInvalid?.();
              return valid;
            })
            .catch(() => false)
        }
        onDiscard={() => reset()}
      />
      <SettingRows>
        <SettingRow
          label="Portal Base URL"
          htmlFor="portal-base-url"
          description="Optional separate origin for the Reporter Portal. Requires an Application URL on a different host. Leave blank to use the Application URL."
          controlClassName="@sm:w-80"
        >
          <Input
            id="portal-base-url"
            type="url"
            placeholder="https://portal.example.com"
            {...register('portalBaseUrl')}
            aria-invalid={!!errors.portalBaseUrl}
          />
          {errors.portalBaseUrl && (
            <p className="text-xs text-destructive">{errors.portalBaseUrl.message}</p>
          )}
        </SettingRow>
        <SettingRow
          label="Team Sign-in to the Reporter Portal"
          htmlFor="portal-team-sign-in"
          description="Lets every BugPin user sign in to the Reporter Portal with their account for a read-only view of the reports from reporters. The first sign-in confirms the user's email address."
        >
          <Controller
            control={control}
            name="portalTeamSignIn"
            render={({ field }) => (
              <Switch
                id="portal-team-sign-in"
                checked={field.value}
                onCheckedChange={field.onChange}
              />
            )}
          />
        </SettingRow>
      </SettingRows>
    </SettingsCard>
  );
}
