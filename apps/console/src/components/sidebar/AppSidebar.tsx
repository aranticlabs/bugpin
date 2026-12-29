import { Link, useLocation } from 'react-router-dom';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '../ui/sidebar';
import { NavMain } from './NavMain';
import { NavSettings } from './NavSettings';
import { NavUser } from './NavUser';
import { useBranding } from '../../contexts/BrandingContext';
import { useTheme } from '../../contexts/ThemeContext';

export function AppSidebar() {
  const { config } = useBranding();
  const { resolvedTheme } = useTheme();
  const location = useLocation();
  const inSettings =
    location.pathname === '/settings' || location.pathname.startsWith('/settings/');

  const logoUrl = resolvedTheme === 'dark' ? config?.logoDarkUrl : config?.logoLightUrl;
  const iconUrl = resolvedTheme === 'dark' ? config?.iconDarkUrl : config?.iconLightUrl;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              tooltip="Home"
              size="lg"
              className="overflow-hidden hover:bg-transparent active:bg-transparent"
            >
              <Link to="/">
                <img
                  src={
                    iconUrl ||
                    (resolvedTheme === 'dark'
                      ? '/branding/dark/icon-dark.svg'
                      : '/branding/light/icon-light.svg')
                  }
                  alt="Icon"
                  className="!size-8 shrink-0 hidden group-data-[collapsible=icon]:block"
                />
                <img
                  src={
                    logoUrl ||
                    (resolvedTheme === 'dark'
                      ? '/branding/dark/logo-dark.svg'
                      : '/branding/light/logo-light.svg')
                  }
                  alt="Logo"
                  className="h-8 w-auto shrink-0 object-contain object-left group-data-[collapsible=icon]:hidden"
                />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>{inSettings ? <NavSettings /> : <NavMain />}</SidebarContent>

      <SidebarFooter>
        <NavUser />
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
