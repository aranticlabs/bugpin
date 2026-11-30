import { useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { Branding } from './Branding';
import { WhiteLabel } from './WhiteLabelSettings';

export function BrandingSettings() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'white-label' ? 'white-label' : 'branding';

  // Both tabs stay mounted so unsaved edits survive switching tabs.
  return (
    <Tabs
      value={tab}
      onValueChange={(next) =>
        setSearchParams(next === 'branding' ? {} : { tab: next }, { replace: true })
      }
      className="max-w-4xl space-y-6"
    >
      <TabsList>
        <TabsTrigger value="branding">Branding</TabsTrigger>
        <TabsTrigger value="white-label">White-label</TabsTrigger>
      </TabsList>
      <TabsContent value="branding" forceMount className="mt-0">
        <Branding />
      </TabsContent>
      <TabsContent value="white-label" forceMount className="mt-0 space-y-6">
        <WhiteLabel />
      </TabsContent>
    </Tabs>
  );
}
