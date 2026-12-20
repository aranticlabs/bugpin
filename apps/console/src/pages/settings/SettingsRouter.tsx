import { Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { AdminRoute } from '../../components/AdminRoute';
import { Spinner } from '../../components/ui/spinner';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { legacySettingsPath } from '../../lib/legacyRoutes';
import {
  SETTINGS_HOME_PATH,
  canOpenSettingsPage,
  canUseApiTokens,
  findSettingsNavItem,
} from '../../lib/settingsNavigation';

const ProfileTabs = lazyWithRetry(() =>
  import('../../components/profile/ProfileTabs').then((m) => ({ default: m.ProfileTabs }))
);
const MyNotificationsCard = lazyWithRetry(() =>
  import('../../components/profile/MyNotificationsCard').then((m) => ({
    default: m.MyNotificationsCard,
  }))
);
const ApiTokens = lazyWithRetry(() =>
  import('./ApiTokens').then((m) => ({ default: m.ApiTokens }))
);
const General = lazyWithRetry(() => import('./Settings').then((m) => ({ default: m.Settings })));
const Workflow = lazyWithRetry(() => import('./Workflow').then((m) => ({ default: m.Workflow })));
const PrioritiesChannels = lazyWithRetry(() =>
  import('./PrioritiesChannels').then((m) => ({ default: m.PrioritiesChannels }))
);
const DataPrivacy = lazyWithRetry(() =>
  import('./DataPrivacy').then((m) => ({ default: m.DataPrivacy }))
);
const Storage = lazyWithRetry(() => import('./Storage').then((m) => ({ default: m.Storage })));
const EmailSettings = lazyWithRetry(() =>
  import('./EmailSettings').then((m) => ({ default: m.EmailSettings }))
);
const Gamification = lazyWithRetry(() =>
  import('./Gamification').then((m) => ({ default: m.Gamification }))
);
const License = lazyWithRetry(() => import('./License').then((m) => ({ default: m.License })));
const Users = lazyWithRetry(() => import('./Users').then((m) => ({ default: m.Users })));
const UserDetail = lazyWithRetry(() =>
  import('./UserDetail').then((m) => ({ default: m.UserDetail }))
);
const InvitationSettings = lazyWithRetry(() =>
  import('./Security').then((m) => ({ default: m.InvitationSettingsCard }))
);
const SessionSettings = lazyWithRetry(() =>
  import('./Security').then((m) => ({ default: m.SessionSettingsCard }))
);
const TwoFactorPolicy = lazyWithRetry(() =>
  import('./Security').then((m) => ({ default: m.TwoFactorPolicyCard }))
);
const PasswordPolicy = lazyWithRetry(() =>
  import('./Security').then((m) => ({ default: m.PasswordPolicyCard }))
);
const NetworkSettings = lazyWithRetry(() =>
  import('./Security').then((m) => ({ default: m.NetworkSettingsCard }))
);
const ProxyToken = lazyWithRetry(() =>
  import('./Security').then((m) => ({ default: m.ProxyTokenCard }))
);
const WidgetButton = lazyWithRetry(() =>
  import('../widget/Button').then((m) => ({ default: m.Button }))
);
const WidgetDialog = lazyWithRetry(() =>
  import('../widget/Dialog').then((m) => ({ default: m.Dialog }))
);
const WidgetFeedbackRatings = lazyWithRetry(() =>
  import('../widget/FeedbackRatings').then((m) => ({ default: m.FeedbackRatings }))
);
const WidgetLanguage = lazyWithRetry(() =>
  import('../widget/Language').then((m) => ({ default: m.Language }))
);
const Capture = lazyWithRetry(() =>
  import('../widget/Capture').then((m) => ({ default: m.Capture }))
);
const NotificationDefaults = lazyWithRetry(() =>
  import('./NotificationDefaults').then((m) => ({ default: m.NotificationDefaults }))
);
const ReporterPortal = lazyWithRetry(() =>
  import('./ReporterPortal').then((m) => ({ default: m.ReporterPortal }))
);
const BrandingSettings = lazyWithRetry(() =>
  import('./BrandingSettings').then((m) => ({ default: m.BrandingSettings }))
);

function SectionFallback() {
  return (
    <div className="flex justify-center py-12">
      <Spinner className="text-primary" />
    </div>
  );
}

function SettingsPage({
  children,
  adminOnly = false,
  wide = false,
  header = true,
}: {
  children: ReactNode;
  adminOnly?: boolean;
  wide?: boolean;
  header?: boolean;
}) {
  const { pathname } = useLocation();
  const current = header ? findSettingsNavItem(pathname)?.item : undefined;
  const page = (
    <div className={wide ? 'space-y-6' : 'max-w-4xl space-y-6'}>
      {current && (
        <div>
          <h2 className="text-xl font-semibold">{current.title}</h2>
          <p className="text-sm text-muted-foreground">{current.description}</p>
        </div>
      )}
      <Suspense fallback={<SectionFallback />}>{children}</Suspense>
    </div>
  );
  return adminOnly ? <AdminRoute>{page}</AdminRoute> : page;
}

function ApiTokensRoute({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return canUseApiTokens(user) ? <>{children}</> : <Navigate to={SETTINGS_HOME_PATH} replace />;
}

function SettingsIndex() {
  const { user } = useAuth();
  const { hash } = useLocation();
  const target = legacySettingsPath('/settings', hash) ?? '/settings/general';
  if (user?.role === 'admin' || canOpenSettingsPage(user, target)) {
    return <Navigate to={target} replace />;
  }
  return <Navigate to={SETTINGS_HOME_PATH} replace />;
}

export function SettingsRouter() {
  return (
    <Routes>
      <Route index element={<SettingsIndex />} />
      <Route
        path="account/profile"
        element={
          <SettingsPage>
            <ProfileTabs />
          </SettingsPage>
        }
      />
      <Route
        path="account/notifications"
        element={
          <SettingsPage>
            <MyNotificationsCard />
          </SettingsPage>
        }
      />
      <Route
        path="account/api-tokens"
        element={
          <ApiTokensRoute>
            <SettingsPage>
              <ApiTokens />
            </SettingsPage>
          </ApiTokensRoute>
        }
      />
      <Route
        path="general"
        element={
          <SettingsPage adminOnly>
            <General />
          </SettingsPage>
        }
      />
      <Route
        path="workflow"
        element={
          <SettingsPage adminOnly wide>
            <Workflow />
          </SettingsPage>
        }
      />
      <Route
        path="priorities-channels"
        element={
          <SettingsPage adminOnly>
            <PrioritiesChannels />
          </SettingsPage>
        }
      />
      <Route
        path="reporter-portal"
        element={
          <SettingsPage adminOnly wide>
            <ReporterPortal />
          </SettingsPage>
        }
      />
      <Route
        path="data-privacy"
        element={
          <SettingsPage adminOnly>
            <DataPrivacy />
          </SettingsPage>
        }
      />
      <Route
        path="gamification"
        element={
          <SettingsPage adminOnly>
            <Gamification />
          </SettingsPage>
        }
      />
      <Route
        path="storage"
        element={
          <SettingsPage adminOnly>
            <Storage />
          </SettingsPage>
        }
      />
      <Route
        path="email"
        element={
          <SettingsPage adminOnly>
            <EmailSettings />
          </SettingsPage>
        }
      />
      <Route
        path="license"
        element={
          <SettingsPage adminOnly>
            <License />
          </SettingsPage>
        }
      />
      <Route
        path="users"
        element={
          <SettingsPage adminOnly header={false}>
            <Users />
            <InvitationSettings />
          </SettingsPage>
        }
      />
      <Route
        path="users/:id"
        element={
          <SettingsPage adminOnly header={false}>
            <UserDetail />
          </SettingsPage>
        }
      />
      <Route
        path="authentication"
        element={
          <SettingsPage adminOnly>
            <SessionSettings />
            <TwoFactorPolicy />
            <PasswordPolicy />
          </SettingsPage>
        }
      />
      <Route
        path="network"
        element={
          <SettingsPage adminOnly>
            <NetworkSettings />
            <ProxyToken />
          </SettingsPage>
        }
      />
      <Route
        path="widget-defaults/launcher-button"
        element={
          <SettingsPage adminOnly wide>
            <WidgetButton />
          </SettingsPage>
        }
      />
      <Route
        path="widget-defaults/dialog"
        element={
          <SettingsPage adminOnly wide>
            <WidgetDialog />
          </SettingsPage>
        }
      />
      <Route
        path="widget-defaults/prompts"
        element={<Navigate to="/settings/widget-defaults/feedback-ratings" replace />}
      />
      <Route
        path="widget-defaults/feedback-ratings"
        element={
          <SettingsPage adminOnly wide>
            <WidgetFeedbackRatings />
          </SettingsPage>
        }
      />
      <Route
        path="widget-defaults/language"
        element={
          <SettingsPage adminOnly>
            <WidgetLanguage />
          </SettingsPage>
        }
      />
      <Route
        path="widget-defaults/capture"
        element={
          <SettingsPage adminOnly>
            <Capture />
          </SettingsPage>
        }
      />
      <Route
        path="notifications"
        element={
          <SettingsPage adminOnly>
            <NotificationDefaults />
          </SettingsPage>
        }
      />
      <Route
        path="branding"
        element={
          <SettingsPage adminOnly>
            <BrandingSettings />
          </SettingsPage>
        }
      />
      <Route path="*" element={<Navigate to="/settings" replace />} />
    </Routes>
  );
}
