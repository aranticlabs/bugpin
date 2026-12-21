import { useState } from 'react';
import type { WidgetProfile, WidgetProfileSummary, WidgetPurpose } from '@shared/widget-profiles';
import {
  useCreateWidgetProfile,
  useDuplicateWidgetProfile,
} from '../../../hooks/useWidgetProfiles';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import { ProfileErrorMessage, PurposeChoices } from './ProfileControls';

export function NewProfileDialog({
  profiles,
  duplicate,
  assignToProjectId,
  onClose,
  onCreated,
}: {
  profiles: WidgetProfileSummary[];
  duplicate?: WidgetProfileSummary;
  assignToProjectId?: string;
  onClose: () => void;
  onCreated: (profile: WidgetProfile) => void;
}) {
  const [name, setName] = useState(duplicate ? duplicate.name + ' copy' : '');
  const [purposes, setPurposes] = useState<WidgetPurpose[]>(
    duplicate?.enabledPurposes ?? ['reports']
  );
  const [source, setSource] = useState('recommended');
  const create = useCreateWidgetProfile();
  const copy = useDuplicateWidgetProfile();
  const busy = create.isPending || copy.isPending;
  function submit() {
    if (!name.trim() || !purposes.length || busy) return;
    if (duplicate) copy.mutate({ id: duplicate.id, name: name.trim() }, { onSuccess: onCreated });
    else
      create.mutate(
        {
          name: name.trim(),
          enabledPurposes: purposes,
          sourceProfileId: source === 'recommended' ? undefined : source.slice(5),
          assignToProjectId,
        },
        { onSuccess: onCreated }
      );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{duplicate ? 'Duplicate profile' : 'New profile'}</DialogTitle>
          <DialogDescription>
            {assignToProjectId
              ? 'Add a profile to the shared library and assign it to this project.'
              : 'Add a profile to the shared library.'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Label className="grid gap-2">
            Profile name
            <Input
              autoFocus
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Label>
          {!duplicate && (
            <>
              <div className="space-y-2">
                <Label htmlFor="copy-profile">Start with</Label>
                <Select
                  value={source}
                  onValueChange={(v) => {
                    setSource(v);
                    setPurposes(
                      profiles.find((p) => 'copy:' + p.id === v)?.enabledPurposes ?? ['reports']
                    );
                  }}
                >
                  <SelectTrigger id="copy-profile">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="recommended">Recommended settings</SelectItem>
                    {profiles.map((p) => (
                      <SelectItem key={p.id} value={'copy:' + p.id}>
                        Copy of {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <PurposeChoices value={purposes} onChange={setPurposes} />
              {!purposes.length && (
                <p role="alert" className="text-sm text-destructive">
                  Enable at least one purpose.
                </p>
              )}
            </>
          )}
          <ProfileErrorMessage error={copy.error ?? create.error} />
          <DialogFooter>
            <Button type="button" disabled={busy} variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy || !name.trim() || !purposes.length}>
              {duplicate ? 'Duplicate' : assignToProjectId ? 'Create and assign' : 'Create profile'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
