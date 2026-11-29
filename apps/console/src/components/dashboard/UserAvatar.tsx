import { UserAvatar as BaseUserAvatar } from '../ui/user-avatar';

export function UserAvatar({
  id,
  name,
  avatarUrl,
  size = 'sm',
  showName = false,
}: {
  id?: string | null;
  name: string;
  avatarUrl?: string | null;
  size?: 'sm' | 'md';
  /** Shows the name as a native tooltip, for avatars that appear without a visible name. */
  showName?: boolean;
}) {
  return (
    <BaseUserAvatar
      id={id}
      name={name}
      avatarUrl={avatarUrl}
      size={size === 'sm' ? 'xs' : 'md'}
      showTitle={showName}
    />
  );
}
