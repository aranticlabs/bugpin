import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { licenseApi } from '../../api/license';
import { LoadError } from '../../components/dashboard/LoadError';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { UpgradePrompt } from '../../components/UpgradePrompt';
import { Spinner } from '../../components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { loadEmailTemplates } from './loadEmailTemplates';
import { LegalFooter } from './LegalFooter';
import { SMTP } from './SMTP';

function TemplatesTab() {
  const license = useQuery({
    queryKey: ['license-features'],
    queryFn: licenseApi.getFeatures,
  });
  const licensed = license.data?.features?.['custom-templates'] === true;
  const editor = useQuery({
    queryKey: ['email-templates-editor'],
    queryFn: loadEmailTemplates,
    enabled: licensed,
    staleTime: Infinity,
    retry: false,
  });

  // A failed background license refresh must not unmount an open draft.
  if (licensed && editor.data) {
    return (
      <ErrorBoundary
        fallback={
          <p role="alert">
            Could not display email templates. Save your changes and reload the page.
          </p>
        }
      >
        <editor.data.EmailTemplates />
      </ErrorBoundary>
    );
  }
  if (!licensed && (license.isError || license.isPaused)) {
    return <LoadError what="license features" onRetry={() => void license.refetch()} />;
  }
  if (licensed && (editor.isError || editor.isPaused)) {
    return <LoadError what="email templates" onRetry={() => void editor.refetch()} />;
  }
  if (license.isSuccess && !licensed) {
    return (
      <UpgradePrompt
        title="Email Templates"
        description="Customize the email notification templates sent to users. Personalize subject lines, content, and styling to match your brand."
      />
    );
  }

  return <Spinner label="Loading email templates" className="mx-auto my-12 text-primary" />;
}

export function EmailSettings() {
  // Once opened, keep Templates mounted so its draft and navigation guard survive tab switches.
  const [visitedTemplates, setVisitedTemplates] = useState(false);

  return (
    <Tabs
      defaultValue="smtp"
      onValueChange={(tab) => {
        if (tab === 'templates') setVisitedTemplates(true);
      }}
      className="space-y-6"
    >
      <TabsList>
        <TabsTrigger value="smtp">SMTP</TabsTrigger>
        <TabsTrigger value="templates">Templates</TabsTrigger>
      </TabsList>
      <TabsContent value="smtp" forceMount className="mt-0 space-y-6">
        <SMTP />
        <LegalFooter />
      </TabsContent>
      <TabsContent value="templates" forceMount className="mt-0">
        {visitedTemplates && <TemplatesTab />}
      </TabsContent>
    </Tabs>
  );
}
