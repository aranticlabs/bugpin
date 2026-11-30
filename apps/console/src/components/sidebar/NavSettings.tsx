import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Crown, Search } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { searchSettingsNavigation, settingsNavigationFor } from '../../lib/settingsNavigation';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '../ui/sidebar';

export function NavSettings() {
  const { user } = useAuth();
  const location = useLocation();
  const { isMobile, setOpenMobile, state } = useSidebar();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  // The collapsed sidebar has no search field, so it lists every page.
  const filter = !isMobile && state === 'collapsed' ? '' : query;
  const groups = searchSettingsNavigation(settingsNavigationFor(user), filter);

  const closeSidebarOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  const openFirstMatch = () => {
    const first = query.trim() ? groups[0]?.items[0] : undefined;
    if (!first) return;
    navigate(first.path);
    setQuery('');
    closeSidebarOnMobile();
  };

  return (
    <>
      <SidebarGroup className="sticky top-0 z-10 bg-sidebar">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip="Back to Console">
              <Link to="/" onClick={closeSidebarOnMobile}>
                <ArrowLeft />
                <span>Back to Console</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <form
          role="search"
          className="relative pt-2 group-data-[collapsible=icon]:hidden"
          onSubmit={(event) => {
            event.preventDefault();
            openFirstMatch();
          }}
        >
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 mt-1 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <SidebarInput
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('');
            }}
            placeholder="Search settings"
            aria-label="Search settings"
            className="rounded-md border pl-8"
          />
        </form>
      </SidebarGroup>
      {/* Stays mounted, so screen readers announce the message when it appears */}
      <p
        role="status"
        className="px-4 text-sm text-muted-foreground group-data-[collapsible=icon]:hidden"
      >
        {groups.length === 0 && <span className="block py-2">No settings found</span>}
      </p>
      {groups.map((group) => (
        <SidebarGroup key={group.label}>
          <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
          <SidebarMenu>
            {group.items.map((item) => (
              <SidebarMenuItem key={item.path}>
                <SidebarMenuButton
                  asChild
                  isActive={
                    location.pathname === item.path || location.pathname.startsWith(`${item.path}/`)
                  }
                  tooltip={item.title}
                >
                  <Link to={item.path} onClick={closeSidebarOnMobile}>
                    <item.icon />
                    <span>{item.title}</span>
                    {item.enterprise && (
                      <>
                        <Crown className="ml-auto text-muted-foreground" aria-hidden="true" />
                        <span className="sr-only">Enterprise feature</span>
                      </>
                    )}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </>
  );
}
