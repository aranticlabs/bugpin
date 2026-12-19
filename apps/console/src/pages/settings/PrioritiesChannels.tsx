import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LoadError } from '../../components/dashboard/LoadError';
import { CategoriesTab } from '../../components/categories/CategoriesTab';
import { ChannelsEditor } from '../../components/channels/ChannelsEditor';
import { PrioritiesEditor } from '../../components/priorities/PrioritiesEditor';
import { SettingsLoadingCard } from '../../components/settings/ItemEditorControls';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Card } from '../../components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { useUpdateSettings } from '../../hooks/useSettings';
import { channelsKeys, useChannelsBundle, type ChannelsBundle } from '../../hooks/useChannels';
import {
  prioritiesKeys,
  usePrioritiesBundle,
  type PrioritiesBundle,
} from '../../hooks/usePriorities';

function GlobalPrioritiesTab() {
  const queryClient = useQueryClient();
  const { bundle, isLoading, loadFailed, refetch } = usePrioritiesBundle();
  const mutation = useUpdateSettings({ successMessage: 'Priorities saved' });
  const customCount = Object.keys(bundle.projectPriorities).length;

  if (isLoading) return <SettingsLoadingCard />;
  if (loadFailed) {
    return (
      <Card>
        <LoadError what="the priorities" onRetry={refetch} />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {customCount > 0 && (
        <Alert role="note" className="border-primary/20 bg-primary/10">
          <AlertDescription>
            {customCount} project{customCount === 1 ? ' uses' : 's use'} custom priorities and{' '}
            {customCount === 1 ? 'is' : 'are'} not affected by changes here.
          </AlertDescription>
        </Alert>
      )}
      <PrioritiesEditor
        saved={bundle.priorities}
        onSave={async (draft) => {
          const { priorities } = await mutation.mutateAsync({ priorities: draft });
          queryClient.setQueryData<PrioritiesBundle>(prioritiesKeys.all, (current) =>
            current ? { ...current, priorities } : current
          );
          return priorities;
        }}
      />
    </div>
  );
}

function GlobalChannelsTab() {
  const queryClient = useQueryClient();
  const { bundle, isLoading, loadFailed, refetch } = useChannelsBundle();
  const mutation = useUpdateSettings({ successMessage: 'Channels saved' });
  const customCount = Object.keys(bundle.projectChannels).length;

  if (isLoading) return <SettingsLoadingCard />;
  if (loadFailed) {
    return (
      <Card>
        <LoadError what="the channels" onRetry={refetch} />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {customCount > 0 && (
        <Alert role="note" className="border-primary/20 bg-primary/10">
          <AlertDescription>
            {customCount} project{customCount === 1 ? ' uses' : 's use'} custom channels and{' '}
            {customCount === 1 ? 'is' : 'are'} not affected by changes here.
          </AlertDescription>
        </Alert>
      )}
      <ChannelsEditor
        saved={bundle.channels}
        onSave={async (draft) => {
          const { channels } = await mutation.mutateAsync({ channels: draft });
          queryClient.setQueryData<ChannelsBundle>(channelsKeys.all, (current) =>
            current ? { ...current, channels } : current
          );
          return channels;
        }}
      />
    </div>
  );
}

export function PrioritiesChannels() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab');
  const activeTab = tab === 'categories' || tab === 'channels' ? tab : 'priorities';

  const handleTabChange = (nextTab: string) => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (nextTab !== 'priorities') next.set('tab', nextTab);
        else next.delete('tab');
        return next;
      },
      { replace: true }
    );
  };

  return (
    <Tabs value={activeTab} onValueChange={handleTabChange} className="flex flex-col gap-4">
      <div className="max-w-full overflow-x-auto">
        <TabsList>
          <TabsTrigger value="priorities">Priorities</TabsTrigger>
          <TabsTrigger value="channels">Channels</TabsTrigger>
          <TabsTrigger value="categories">Categories</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="priorities" forceMount className="mt-0">
        <GlobalPrioritiesTab />
      </TabsContent>
      <TabsContent value="channels" forceMount className="mt-0">
        <GlobalChannelsTab />
      </TabsContent>
      <TabsContent value="categories" forceMount className="mt-0">
        <CategoriesTab />
      </TabsContent>
    </Tabs>
  );
}
