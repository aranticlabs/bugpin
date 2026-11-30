import { Avatar, AvatarFallback, AvatarImage } from './avatar';
import { getAvatarColor, getAvatarInitials } from '@shared-ui/lib/avatar';
import { cn } from '../../lib/utils';

const SIZES = {
  xs: { avatar: 'size-6', fallback: 'text-2xs' },
  sm: { avatar: 'size-7', fallback: 'text-2xs' },
  md: { avatar: 'size-8', fallback: 'text-xs' },
  lg: { avatar: 'size-10', fallback: 'text-sm' },
  xl: { avatar: 'size-14', fallback: 'text-lg' },
  '2xl': { avatar: 'size-16', fallback: 'text-2xl' },
  '3xl': { avatar: 'size-32', fallback: 'text-5xl' },
} as const;

export type UserAvatarSize = keyof typeof SIZES;

export function UserAvatar({
  id,
  name,
  email,
  avatarUrl,
  size = 'md',
  showTitle = false,
  className,
  fallbackClassName,
}: {
  id?: string | null;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  size?: UserAvatarSize;
  showTitle?: boolean;
  className?: string;
  fallbackClassName?: string;
}) {
  const trimmedUrl = avatarUrl?.trim() || undefined;
  const seed = id || email || name || undefined;
  const label = name?.trim() || email?.trim() || 'User';

  return (
    <Avatar
      key={trimmedUrl ?? 'no-avatar'}
      className={cn(SIZES[size].avatar, className)}
      title={showTitle ? label : undefined}
    >
      {trimmedUrl ? <AvatarImage src={trimmedUrl} alt={label} /> : null}
      <AvatarFallback className={cn(SIZES[size].fallback, getAvatarColor(seed), fallbackClassName)}>
        {getAvatarInitials(name, email)}
      </AvatarFallback>
    </Avatar>
  );
}
