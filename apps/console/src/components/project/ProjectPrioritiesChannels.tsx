import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { toast } from 'sonner';
import type { ChannelSettings } from '@shared/channels';
import type { PrioritySettings } from '@shared/priorities';
import { api } from '../../api/client';
import { channelsKeys } from '../../hooks/useChannels';
import { prioritiesKeys } from '../../hooks/usePriorities';
import { apiErrorMessage } from '../../lib/apiError';
import { CategoriesTab } from '../categories/CategoriesTab';
import { ChannelsEditor } from '../channels/ChannelsEditor';
import { LoadError } from '../dashboard/LoadError';
import { PrioritiesEditor } from '../priorities/PrioritiesEditor';
import { SettingsLoadingCard } from '../settings/ItemEditorControls';
import { Alert, AlertDescription } from '../ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Card } from '../ui/card';
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';

interface ProjectPrioritiesBundle {
  priorities: PrioritySettings;
  isCustom: boolean;
  globalPriorities: PrioritySettings;
}

type ProjectPrioritiesResponse = Pick<ProjectPrioritiesBundle, 'priorities' | 'isCustom'>;

interface ProjectChannelsBundle {
  channels: ChannelSettings;
  isCustom: boolean;
  globalChannels: ChannelSettings;
}

type ProjectChannelsResponse = Pick<ProjectChannelsBundle, 'channels' | 'isCustom'>;

function ProjectPrioritiesTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [confirmRevert, setConfirmRevert] = useState(false);
  const queryKey = prioritiesKeys.project(projectId);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: async () =>
      (await api.get(`/projects/${projectId}/priorities`)).data as ProjectPrioritiesBundle,
  });

  const refresh = (next: ProjectPrioritiesResponse) => {
    queryClient.setQueryData<ProjectPrioritiesBundle>(queryKey, (current) =>
      current ? { ...current, ...next } : current
    );
    void queryClient.invalidateQueries({ queryKey: prioritiesKeys.all });
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
  };

  const save = useMutation({
    mutationFn: async (priorities: PrioritySettings) =>
      (await api.put(`/projects/${projectId}/priorities`, priorities))
        .data as ProjectPrioritiesResponse,
    onSuccess: refresh,
  });

  const revert = useMutation({
    mutationFn: async () =>
      (await api.delete(`/projects/${projectId}/priorities`)).data as ProjectPrioritiesResponse,
    onSuccess: (next) => {
      refresh(next);
      toast.success('The project now uses the global priorities');
    },
    onError: (error) => toast.error(apiErrorMessage(error, 'Failed to revert priorities')),
  });

  if (isError && !data) {
    return (
      <Card>
        <LoadError what="the project priorities" onRetry={() => void refetch()} />
      </Card>
    );
  }
  if (isLoading || !data) return <SettingsLoadingCard />;

  const customSwitch = (
    <div className="flex shrink-0 items-center gap-2">
      <Label htmlFor="use-custom-priorities" className="text-sm font-normal text-muted-foreground">
        Custom
      </Label>
      <Switch
        id="use-custom-priorities"
        aria-label="Use custom priorities for this project"
        checked={data.isCustom}
        disabled={save.isPending || revert.isPending}
        onCheckedChange={(checked) => {
          if (checked) {
            save.mutate(data.globalPriorities, {
              onSuccess: () => toast.success('The project now has its own priorities'),
              onError: (error) =>
                toast.error(apiErrorMessage(error, 'Failed to create custom priorities')),
            });
          } else {
            setConfirmRevert(true);
          }
        }}
      />
    </div>
  );

  return (
    <div className="space-y-4">
      {!data.isCustom && (
        <Alert role="note" className="max-w-4xl border-primary/20 bg-primary/10">
          <Info className="h-4 w-4" />
          <AlertDescription>
            Inherits the global priorities. Turn on Custom to change them for this project. Edit the
            global{' '}
            <Link to="/settings/priorities-channels" className="underline">
              Report Settings
            </Link>
            .
          </AlertDescription>
        </Alert>
      )}

      <PrioritiesEditor
        key={`${projectId}:${data.isCustom ? 'custom' : 'inherited'}`}
        saved={data.priorities}
        projectId={projectId}
        readOnly={!data.isCustom}
        toolbar={customSwitch}
        onSave={async (draft) => {
          try {
            const next = await save.mutateAsync(draft);
            toast.success('Priorities saved');
            return next.priorities;
          } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to save priorities'));
            throw error;
          }
        }}
      />

      <AlertDialog open={confirmRevert} onOpenChange={setConfirmRevert}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use the global priorities again?</AlertDialogTitle>
            <AlertDialogDescription>
              This project's custom priorities are removed. Reverting fails while reports still use
              a priority the global list does not have.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => revert.mutate()}>
              Use global priorities
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ProjectChannelsTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [confirmRevert, setConfirmRevert] = useState(false);
  const queryKey = channelsKeys.project(projectId);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: async () =>
      (await api.get(`/projects/${projectId}/channels`)).data as ProjectChannelsBundle,
  });

  const refresh = (next: ProjectChannelsResponse) => {
    queryClient.setQueryData<ProjectChannelsBundle>(queryKey, (current) =>
      current ? { ...current, ...next } : current
    );
    void queryClient.invalidateQueries({ queryKey: channelsKeys.all });
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
  };

  const save = useMutation({
    mutationFn: async (channels: ChannelSettings) =>
      (await api.put(`/projects/${projectId}/channels`, channels)).data as ProjectChannelsResponse,
    onSuccess: refresh,
  });

  const revert = useMutation({
    mutationFn: async () =>
      (await api.delete(`/projects/${projectId}/channels`)).data as ProjectChannelsResponse,
    onSuccess: (next) => {
      refresh(next);
      toast.success('The project now uses the global channels');
    },
    onError: (error) => toast.error(apiErrorMessage(error, 'Failed to revert channels')),
  });

  if (isError && !data) {
    return (
      <Card>
        <LoadError what="the project channels" onRetry={() => void refetch()} />
      </Card>
    );
  }
  if (isLoading || !data) return <SettingsLoadingCard />;

  const customSwitch = (
    <div className="flex shrink-0 items-center gap-2">
      <Label htmlFor="use-custom-channels" className="text-sm font-normal text-muted-foreground">
        Custom
      </Label>
      <Switch
        id="use-custom-channels"
        aria-label="Use custom channels for this project"
        checked={data.isCustom}
        disabled={save.isPending || revert.isPending}
        onCheckedChange={(checked) => {
          if (checked) {
            save.mutate(data.globalChannels, {
              onSuccess: () => toast.success('The project now has its own channels'),
              onError: (error) =>
                toast.error(apiErrorMessage(error, 'Failed to create custom channels')),
            });
          } else {
            setConfirmRevert(true);
          }
        }}
      />
    </div>
  );

  return (
    <div className="space-y-4">
      {!data.isCustom && (
        <Alert role="note" className="max-w-4xl border-primary/20 bg-primary/10">
          <Info className="h-4 w-4" />
          <AlertDescription>
            Inherits the global channels. Turn on Custom to change them for this project. Edit the
            global{' '}
            <Link to="/settings/priorities-channels?tab=channels" className="underline">
              Report Settings
            </Link>
            .
          </AlertDescription>
        </Alert>
      )}

      <ChannelsEditor
        key={`${projectId}:${data.isCustom ? 'custom' : 'inherited'}`}
        saved={data.channels}
        projectId={projectId}
        readOnly={!data.isCustom}
        toolbar={customSwitch}
        onSave={async (draft) => {
          try {
            const next = await save.mutateAsync(draft);
            toast.success('Channels saved');
            return next.channels;
          } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to save channels'));
            throw error;
          }
        }}
      />

      <AlertDialog open={confirmRevert} onOpenChange={setConfirmRevert}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use the global channels again?</AlertDialogTitle>
            <AlertDialogDescription>
              This project's custom channels are removed. Reverting fails while reports still use a
              channel the global list does not have.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => revert.mutate()}>
              Use global channels
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function ProjectPrioritiesChannels({ projectId }: { projectId: string }) {
  const [params, setParams] = useSearchParams();
  const section = params.get('section');
  return (
    <Tabs
      value={section === 'categories' || section === 'channels' ? section : 'priorities'}
      onValueChange={(value) => {
        const next = new URLSearchParams(params);
        next.set('section', value);
        setParams(next, { replace: true });
      }}
      className="flex flex-col gap-4"
    >
      <div className="max-w-full overflow-x-auto">
        <TabsList>
          <TabsTrigger value="priorities">Priorities</TabsTrigger>
          <TabsTrigger value="channels">Channels</TabsTrigger>
          <TabsTrigger value="categories">Categories</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="priorities" forceMount className="mt-0">
        <ProjectPrioritiesTab projectId={projectId} />
      </TabsContent>
      <TabsContent value="channels" forceMount className="mt-0">
        <ProjectChannelsTab projectId={projectId} />
      </TabsContent>
      <TabsContent value="categories" forceMount className="mt-0">
        <CategoriesTab projectId={projectId} />
      </TabsContent>
    </Tabs>
  );
}
