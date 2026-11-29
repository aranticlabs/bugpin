import { useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { PortalSetup } from './PortalSetup';
import { ReporterPortalDefaults } from './ReporterPortalDefaults';
import { Reporters } from './Reporters';
import { ReporterPortalLimitsCard } from './Security';

const TABS = ['settings', 'reporters', 'rate-limits'] as const;

export function ReporterPortal() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = TABS.find((value) => value === searchParams.get('tab')) ?? 'settings';

  const selectTab = (next: string) =>
    setSearchParams(next === 'settings' ? {} : { tab: next }, { replace: true });

  // The settings and rate limit forms stay mounted so unsaved edits survive switching tabs.
  return (
    <Tabs value={tab} onValueChange={selectTab} className="space-y-6">
      <TabsList>
        <TabsTrigger value="settings">Settings</TabsTrigger>
        <TabsTrigger value="reporters">Reporters</TabsTrigger>
        <TabsTrigger value="rate-limits">Rate Limits</TabsTrigger>
      </TabsList>
      <TabsContent value="settings" forceMount className="mt-0 max-w-4xl space-y-6">
        <PortalSetup onInvalid={() => selectTab('settings')} />
        <ReporterPortalDefaults />
      </TabsContent>
      <TabsContent value="reporters" className="mt-0">
        <Reporters />
      </TabsContent>
      <TabsContent value="rate-limits" forceMount className="mt-0 max-w-4xl">
        <ReporterPortalLimitsCard />
      </TabsContent>
    </Tabs>
  );
}
