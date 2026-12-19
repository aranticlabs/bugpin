import { Link, useLocation } from 'react-router-dom';
import { MessagesSquare } from 'lucide-react';
import { SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from '../ui/sidebar';

export function FeedbackLink({ count, onNavigate }: { count?: number; onNavigate: () => void }) {
  const location = useLocation();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={location.pathname === '/feedback'}
        tooltip={count === undefined ? 'Feedback' : `Feedback (${count} need review)`}
      >
        <Link to="/feedback" onClick={onNavigate}>
          <MessagesSquare />
          <span>Feedback</span>
        </Link>
      </SidebarMenuButton>
      {count !== undefined && (
        <SidebarMenuBadge
          aria-label={`${count} feedback submissions need review`}
          className="text-muted-foreground"
        >
          {count}
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  );
}
