import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { licenseApi } from '../../api/license';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { UpgradePrompt } from '../../components/UpgradePrompt';
import { Spinner } from '../../components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { reloadOnChunkError } from '../../lib/lazyWithRetry';
import { LegalFooter } from './LegalFooter';
import { SMTP } from './SMTP';

const EmailTemplates = lazy(() =>
  import('./EmailTemplates').then((m) => ({ default: m.EmailTemplates }))
);

function TemplatesTab() {
  const { data, isLoading } = useQuery({
    queryKey: ['license-features'],
    queryFn: licenseApi.getFeatures,
  });

  const loading = (
    <Spinner label="Loading email templates" className="mx-auto my-12 text-primary" />
  );
  if (isLoading) return loading;

  if (!data?.features?.['custom-templates']) {
    return (
      <UpgradePrompt
        title="Email Templates"
        description="Customize the email notification templates sent to users. Personalize subject lines, content, and styling to match your brand."
      />
    );
  }

  return (
    <ErrorBoundary
      // Retry only while mounted. If the unsaved changes prompt cancels the reload, show the error.
      onError={reloadOnChunkError}
      fallback={
        <p role="alert">Could not load email templates. Save your changes and reload the page.</p>
      }
    >
      <Suspense fallback={loading}>
        <EmailTemplates />
      </Suspense>
    </ErrorBoundary>
  );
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
