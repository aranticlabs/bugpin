import type { LucideIcon } from 'lucide-react';
import {
  Bell,
  Globe,
  HardDrive,
  Key,
  KeyRound,
  ListTree,
  Mail,
  MessagesSquare,
  MousePointerClick,
  Palette,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Tags,
  Trophy,
  User,
  UsersRound,
} from 'lucide-react';
import type { User as AppUser } from '@shared/types';

export interface SettingsNavItem {
  title: string;
  path: string;
  icon: LucideIcon;
  description: string;
  adminOnly?: boolean;
  requiresApiAccess?: boolean;
  enterprise?: boolean;
  /** Further search terms for content of the page that its title does not name */
  keywords?: string[];
}

export interface SettingsNavGroup {
  label: string;
  adminOnly?: boolean;
  items: SettingsNavItem[];
}

export const SETTINGS_HOME_PATH = '/settings/account/profile';

export const SETTINGS_NAVIGATION: SettingsNavGroup[] = [
  {
    label: 'Account',
    items: [
      {
        title: 'Profile',
        description: 'Manage your account details and security',
        path: '/settings/account/profile',
        icon: User,
        keywords: ['password', 'avatar', 'two-factor', '2FA', 'passkey', 'sessions'],
      },
      {
        title: 'Notifications',
        description: 'Choose which notifications you receive',
        path: '/settings/account/notifications',
        icon: Bell,
        keywords: ['email'],
      },
      {
        title: 'API Tokens',
        description: 'Create and manage tokens for API access',
        path: '/settings/account/api-tokens',
        icon: Key,
        requiresApiAccess: true,
        enterprise: true,
      },
    ],
  },
  {
    label: 'Workspace',
    adminOnly: true,
    items: [
      {
        title: 'Workflow',
        description:
          'Report statuses and the transitions between them. Projects can use their own workflow.',
        path: '/settings/workflow',
        icon: ListTree,
        keywords: ['statuses', 'transitions', 'diagram', 'board'],
      },
      {
        title: 'Report Settings',
        description:
          'Configure categories, priorities and manual intake channels. Projects can use their own.',
        path: '/settings/priorities-channels',
        icon: Tags,
        keywords: ['priority', 'channel', 'source', 'category'],
      },
      {
        title: 'Reporter Portal',
        description: 'Portal setup, reporter accounts and rate limits',
        path: '/settings/reporter-portal',
        icon: MessagesSquare,
        keywords: ['Portal Base URL', 'team sign-in', 'reporters', 'rate limits', 'claimable'],
      },
      {
        title: 'Notifications',
        description:
          'Default email notifications for the team and for reporters. Projects can override them.',
        path: '/settings/notifications',
        icon: Bell,
        keywords: ['email', 'team', 'reporters'],
      },
    ],
  },
  {
    label: 'Widget',
    adminOnly: true,
    items: [
      {
        title: 'Profiles',
        description: 'Configure widget forms, appearance and capture across projects.',
        path: '/settings/widget/profiles',
        icon: MousePointerClick,
        keywords: [
          'widget defaults',
          'launcher button',
          'position',
          'colors',
          'icon',
          'dialog',
          'title',
          'placeholders',
          'feedback & ratings',
          'invitations',
          'timing',
          'capture',
          'screenshot',
          'recording',
          'diagnostics',
          'console',
          'microphone',
          'live annotation',
          'selector',
          'language',
          'translation',
          'locale',
        ],
      },
    ],
  },
  {
    label: 'Team',
    adminOnly: true,
    items: [
      {
        title: 'Users',
        description: 'Manage user accounts and permissions',
        path: '/settings/users',
        icon: UsersRound,
        keywords: ['invitations', 'roles', 'members'],
      },
      {
        title: 'Gamification',
        description: 'Levels and achievements on the dashboard',
        path: '/settings/gamification',
        icon: Trophy,
        keywords: ['XP', 'ranking'],
      },
    ],
  },
  {
    label: 'Security & Privacy',
    adminOnly: true,
    items: [
      {
        title: 'Authentication',
        description: 'Sessions, two-factor enforcement and password policy',
        path: '/settings/authentication',
        icon: ShieldCheck,
        keywords: ['2FA', 'login', 'session duration'],
      },
      {
        title: 'Privacy & Data',
        description: 'Manage data retention, deletion and privacy controls',
        path: '/settings/data-privacy',
        icon: Shield,
        keywords: ['retention', 'delete all data', 'GDPR', 'EU Privacy Mode'],
      },
      {
        title: 'Network',
        description: 'HTTPS enforcement, proxy token and widget rate limiting',
        path: '/settings/network',
        icon: Globe,
        keywords: ['HTTPS', 'proxy', 'requests per minute'],
      },
    ],
  },
  {
    label: 'System',
    adminOnly: true,
    items: [
      {
        title: 'General',
        description: 'Application name, URL and update checks',
        path: '/settings/general',
        icon: SlidersHorizontal,
        keywords: ['Application URL', 'updates', 'correspondence language', 'reporter emails'],
      },
      {
        title: 'Email',
        description: 'Configure outgoing email and notification templates',
        path: '/settings/email',
        icon: Mail,
        keywords: ['SMTP', 'templates', 'legal footer'],
      },
      {
        title: 'Storage',
        description: 'Manage upload limits and file storage',
        path: '/settings/storage',
        icon: HardDrive,
        keywords: ['S3', 'files', 'migration', 'images', 'video', 'quota'],
      },
      {
        title: 'Branding',
        description: 'Logos, brand colors and white-label',
        path: '/settings/branding',
        icon: Palette,
        enterprise: true,
        keywords: ['logo', 'colors', 'favicon', 'white-label', 'powered by'],
      },
      {
        title: 'License',
        description: 'Manage your Enterprise license',
        path: '/settings/license',
        icon: KeyRound,
        enterprise: true,
      },
    ],
  },
];

type NavigationUser = Pick<AppUser, 'role' | 'apiAccessEnabled'> | null | undefined;

export function canUseApiTokens(user: NavigationUser): boolean {
  return user?.role === 'admin' || user?.apiAccessEnabled === true;
}

export function settingsNavigationFor(user: NavigationUser): SettingsNavGroup[] {
  const isAdmin = user?.role === 'admin';
  const isVisible = (item: SettingsNavItem) =>
    (isAdmin || !item.adminOnly) && (!item.requiresApiAccess || canUseApiTokens(user));
  return SETTINGS_NAVIGATION.filter((group) => isAdmin || !group.adminOnly)
    .map((group) => ({ ...group, items: group.items.filter(isVisible) }))
    .filter((group) => group.items.length > 0);
}

/** Keeps the pages whose group, title, description or keywords contain the query */
export function searchSettingsNavigation(
  groups: SettingsNavGroup[],
  query: string
): SettingsNavGroup[] {
  const term = query.trim().toLowerCase();
  if (!term) return groups;
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        [group.label, item.title, item.description, ...(item.keywords ?? [])].some((text) =>
          text.toLowerCase().includes(term)
        )
      ),
    }))
    .filter((group) => group.items.length > 0);
}

export function isSettingsPath(pathname: string): boolean {
  return pathname === '/settings' || pathname.startsWith('/settings/');
}

/** Whether the settings navigation of this user contains the page at `path` */
export function canOpenSettingsPage(user: NavigationUser, path: string): boolean {
  return settingsNavigationFor(user).some((group) =>
    group.items.some((item) => item.path === path)
  );
}

export function findSettingsNavItem(
  pathname: string
): { group: SettingsNavGroup; item: SettingsNavItem } | null {
  for (const group of SETTINGS_NAVIGATION) {
    const item = group.items.find(
      (candidate) => pathname === candidate.path || pathname.startsWith(`${candidate.path}/`)
    );
    if (item) return { group, item };
  }
  return null;
}
