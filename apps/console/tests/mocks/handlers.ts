import { defaultCategorySettings } from '@shared/categories';
import { http, HttpResponse } from 'msw';
import { DEFAULT_CHANNEL_SETTINGS } from '@shared/channels';
import { DEFAULT_PRIORITY_SETTINGS } from '@shared/priorities';
import { DEFAULT_WORKFLOW_SETTINGS } from '@shared/workflow';
import { DEFAULT_PASSWORD_POLICY } from '@shared/password-policy';
import { UNASSIGNED_FILTER } from '@shared/types';
import type {
  DashboardOverview,
  DashboardPersonal,
  GamificationSettings,
  TwoFactorStatus,
} from '@shared/types';
import { mockStaffConversationPortal } from './reporter-messages';

// Mock data
export const mockUsers = {
  admin: {
    id: 'user-1',
    email: 'admin@example.com',
    name: 'Admin User',
    avatarUrl: 'https://example.com/avatars/admin.png',
    role: 'admin' as const,
    isActive: true,
    invitationAcceptedAt: '2024-01-01T00:00:00Z',
    defaultProjects: [{ id: 'project-2', name: 'Another Project' }],
  },
  editor: {
    id: 'user-2',
    email: 'editor@example.com',
    name: 'Editor User',
    avatarUrl: 'https://example.com/avatars/editor.png',
    role: 'editor' as const,
    isActive: true,
    invitationAcceptedAt: '2024-01-01T00:00:00Z',
    defaultProjects: [{ id: 'project-1', name: 'Test Project' }],
  },
  viewer: {
    id: 'user-3',
    email: 'viewer@example.com',
    name: 'Viewer User',
    avatarUrl: 'https://example.com/avatars/viewer.png',
    role: 'viewer' as const,
    isActive: true,
    invitationAcceptedAt: '2024-01-01T00:00:00Z',
    defaultProjects: [],
  },
  pending: {
    id: 'user-4',
    email: 'pending@example.com',
    name: 'Pending User',
    role: 'viewer' as const,
    defaultProjects: [],
    invitationSentAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(), // 2 days ago
  },
};

export const mockProjects = [
  {
    id: 'project-1',
    name: 'Test Project',
    apiKey: 'test-api-key-123',
    settings: {
      defaultAssigneeUserId: 'user-2',
    },
    reportsCount: 5,
    isActive: true,
    position: 0,
  },
  {
    id: 'project-2',
    name: 'Another Project',
    apiKey: 'test-api-key-456',
    settings: {
      defaultAssigneeUserId: 'user-1',
    },
    reportsCount: 12,
    isActive: true,
    position: 1,
  },
];

export const mockReports = [
  {
    id: 'report-1',
    source: 'widget' as const,
    title: 'Button not working',
    description: 'The submit button does not respond to clicks',
    status: 'open',
    priority: 'high',
    projectId: 'project-1',
    assignedTo: 'user-2',
    assignee: {
      id: 'user-2',
      name: 'Editor User',
      email: 'editor@example.com',
      avatarUrl: 'https://example.com/avatars/editor.png',
    },
    reporterEmail: 'user@example.com',
    reporterName: 'John Doe',
    createdAt: '2024-01-15T10:30:00Z',
    updatedAt: '2024-01-15T10:30:00Z',
    metadata: {
      url: 'https://example.com/page',
      browser: { name: 'Chrome', version: '120.0.0', userAgent: 'Chrome/120.0.0' },
      device: { type: 'desktop', os: 'macOS', osVersion: '14.0' },
      viewport: { width: 1920, height: 1080, devicePixelRatio: 1 },
      timestamp: '2024-01-15T10:30:00Z',
      consoleErrors: [],
    },
    githubSyncStatus: 'synced' as const,
    githubIssueNumber: 42,
    githubIssueUrl: 'https://github.com/testorg/testrepo/issues/42',
    githubSyncedAt: '2024-01-15T10:35:00Z',
  },
  {
    id: 'report-2',
    source: 'widget' as const,
    title: 'Page layout broken',
    description: 'The page layout is broken on mobile',
    status: 'in_progress',
    priority: 'medium',
    projectId: 'project-1',
    assignedTo: 'user-1',
    assignee: {
      id: 'user-1',
      name: 'Admin User',
      email: 'admin@example.com',
      avatarUrl: 'https://example.com/avatars/admin.png',
    },
    reporterEmail: 'another@example.com',
    reporterName: 'Jane Smith',
    createdAt: '2024-01-14T09:00:00Z',
    updatedAt: '2024-01-15T11:00:00Z',
    metadata: {
      url: 'https://example.com/mobile',
      browser: { name: 'Safari', version: '17.0', userAgent: 'Safari/17.0' },
      device: { type: 'mobile', os: 'iOS', osVersion: '17.0' },
      viewport: { width: 390, height: 844, devicePixelRatio: 3 },
      timestamp: '2024-01-14T09:00:00Z',
      consoleErrors: [{ message: 'TypeError: Cannot read property' }],
    },
    githubSyncStatus: 'error' as const,
    githubSyncError: 'GitHub API rate limit exceeded',
  },
  {
    id: 'report-3',
    source: 'manual' as const,
    title: 'Form validation issue',
    description: 'Form does not validate email properly',
    status: 'open',
    priority: 'low',
    projectId: 'project-1',
    reporterEmail: 'test@example.com',
    reporterName: 'Test User',
    createdAt: '2024-01-16T08:00:00Z',
    updatedAt: '2024-01-16T08:00:00Z',
    metadata: {
      url: 'https://example.com/form',
      timestamp: '2024-01-16T08:00:00Z',
      manualContext: {
        channel: 'email',
        submittedByUserId: 'user-1',
      },
    },
    githubSyncStatus: 'pending' as const,
  },
];

export const mockBrandingConfig = {
  primaryColor: '#0f172a',
  logoLightUrl: '/branding/light/logo-light.svg',
  logoDarkUrl: '/branding/dark/logo-dark.svg',
  iconLightUrl: '/branding/light/icon-light.svg',
  iconDarkUrl: '/branding/dark/icon-dark.svg',
  faviconLightVersion: 'v1',
  faviconDarkVersion: 'v1',
  consoleThemeColors: {
    lightButtonColor: '#1d4ed8',
    lightTextColor: '#ffffff',
    lightButtonHoverColor: '#1e40af',
    lightTextHoverColor: '#ffffff',
    darkButtonColor: '#38bdf8',
    darkTextColor: '#0f172a',
    darkButtonHoverColor: '#0ea5e9',
    darkTextHoverColor: '#0f172a',
  },
  widgetPrimaryColors: {
    lightButtonColor: '#10b981',
    lightTextColor: '#ffffff',
    lightButtonHoverColor: '#059669',
    lightTextHoverColor: '#ffffff',
    darkButtonColor: '#34d399',
    darkTextColor: '#0f172a',
    darkButtonHoverColor: '#10b981',
    darkTextHoverColor: '#0f172a',
  },
};

const mockKpi = (value: number, previous: number) => ({
  value,
  previous,
  series: Array.from({ length: 30 }, (_, index) => Math.max(0, value - 29 + index)),
});

export const mockDashboardOverview: DashboardOverview = {
  period: { start: '2026-10-01', end: '2026-10-30', previousStart: '2026-09-01', interval: 'day' },
  kpis: {
    backlog: mockKpi(12, 15),
    created: mockKpi(9, 6),
    resolved: mockKpi(7, 5),
    resolveHours: mockKpi(30, 40),
  },
  intake: Array.from({ length: 30 }, (_, index) => ({
    date: `2026-10-${String(index + 1).padStart(2, '0')}`,
    created: index % 4,
    resolved: index % 3,
  })),
  backlogByPriority: { highest: 2, high: 3, medium: 4, low: 2, lowest: 1 },
  needsAttention: [
    {
      id: 'report-attention',
      title: 'Checkout fails on submit',
      projectName: 'Test Project',
      status: 'open',
      priority: 'highest',
      reason: 'unassigned',
      since: new Date().toISOString(),
    },
  ],
  needsAttentionTotal: 1,
  activity: [
    {
      id: 'history-1',
      reportId: 'report-1',
      reportTitle: 'Login button broken',
      userId: 'user-2',
      userName: 'Editor User',
      action: 'status_changed',
      oldValue: 'open',
      newValue: 'resolved',
      createdAt: new Date().toISOString(),
      actor: 'user',
    },
  ],
};

export const mockDashboardPersonal: DashboardPersonal = {
  assignedOpen: 3,
  oldestAssignedAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
  resolvedThisMonth: 8,
  resolvedLastMonth: 5,
  resolveTime: {
    medianHours: 26,
    previousMedianHours: 31,
    teamMedianHours: 30,
    bestHours: 4,
    resolvedLast30Days: 8,
    weekly: Array.from({ length: 12 }, (_, index) => ({
      weekStart: new Date(Date.now() - (12 - index) * 7 * 86_400_000).toISOString(),
      mine: 40 - index,
      team: 35,
    })),
    byPriority: [
      { priority: 'highest', mine: 4, team: 6 },
      { priority: 'high', mine: 11, team: 14 },
      { priority: 'medium', mine: 26, team: 30 },
      { priority: 'low', mine: null, team: 45 },
      { priority: 'lowest', mine: null, team: null },
    ],
  },
  gamification: null,
  resolveXp: {},
};

const mockGamificationSettings: GamificationSettings = {
  enabled: false,
  newUsersDefault: true,
  allowOptOut: true,
  showRanking: true,
  users: [
    {
      id: 'user-1',
      name: 'Admin User',
      email: 'admin@example.com',
      role: 'admin',
      enabled: true,
      optedOut: false,
    },
    {
      id: 'user-3',
      name: 'Viewer User',
      email: 'viewer@example.com',
      role: 'viewer',
      enabled: true,
      optedOut: false,
    },
  ],
};

export const mockStats = {
  total: 17,
  byStatus: {
    open: 8,
    in_progress: 4,
    resolved: 3,
    closed: 2,
  },
  byPriority: {
    highest: 2,
    high: 5,
    medium: 6,
    low: 3,
    lowest: 1,
  },
};

// Default handlers
export const handlers = [
  http.get('/api/v2/settings/reporter-portal', () =>
    HttpResponse.json({ success: true, prerequisites: [], claimableReports: 0 })
  ),
  http.get('/api/v2/templates', () => HttpResponse.json({ success: true, templates: {} })),
  http.get('/api/v2/templates/:type/defaults', () =>
    HttpResponse.json({ success: true, templates: {} })
  ),
  http.get('/api/v2/reports/feedback/count', () => HttpResponse.json({ success: true, count: 0 })),
  http.get('/api/v2/reports/reporter-activity/count', () =>
    HttpResponse.json({ success: true, count: 0 })
  ),
  http.post('/api/v2/reports/:id/reporter-activity/seen', () =>
    HttpResponse.json({ success: true })
  ),

  http.get('/api/v2/user-preferences/me', () =>
    HttpResponse.json({ success: true, preferences: {} })
  ),
  http.patch('/api/v2/user-preferences/me', async ({ request }) =>
    HttpResponse.json({ success: true, preferences: await request.json() })
  ),
  // Auth endpoints
  http.get('/api/v2/auth/password-policy', () =>
    HttpResponse.json({ success: true, policy: DEFAULT_PASSWORD_POLICY })
  ),
  http.get('/api/v2/auth/two-factor', () =>
    HttpResponse.json({
      success: true,
      status: {
        totpEnabled: false,
        passkeys: [],
        recoveryCodesRemaining: 0,
        policy: 'off',
        setupRequired: false,
      } satisfies TwoFactorStatus,
    })
  ),
  http.get('/api/v2/auth/portal-team-sign-in', () =>
    HttpResponse.json({ success: true, url: null })
  ),
  http.get('/api/v2/auth/me', () => {
    return HttpResponse.json({
      success: true,
      authenticated: true,
      user: mockUsers.admin,
    });
  }),

  http.post('/api/v2/auth/login', async ({ request }) => {
    const body = (await request.json()) as { email: string; password: string };

    if (body.email === 'admin@example.com' && body.password === 'password123') {
      return HttpResponse.json({
        success: true,
        user: mockUsers.admin,
      });
    }

    return HttpResponse.json({ success: false, message: 'Invalid credentials' }, { status: 401 });
  }),

  http.post('/api/v2/auth/logout', () => {
    return HttpResponse.json({ success: true });
  }),

  // Branding endpoints
  http.get('/api/v2/branding/config', () => {
    return HttpResponse.json({
      success: true,
      config: mockBrandingConfig,
    });
  }),

  // User profile endpoints
  http.patch('/api/v2/users/me/profile', async ({ request }) => {
    const body = (await request.json()) as { name?: string; email?: string };
    return HttpResponse.json({
      success: true,
      user: { ...mockUsers.admin, ...body },
    });
  }),

  http.post('/api/v2/users/me/avatar', () => {
    return HttpResponse.json({
      success: true,
      url: '/uploads/avatar.png',
    });
  }),

  http.delete('/api/v2/users/me/avatar', () => {
    return HttpResponse.json({ success: true });
  }),

  // Reports endpoints
  http.get('/api/v2/reports', ({ request }) => {
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const priority = url.searchParams.get('priority');
    const assignedTo = url.searchParams.get('assignedTo');
    const source = url.searchParams.get('source');
    const limit = parseInt(url.searchParams.get('limit') || '20', 10);

    let filtered = [...mockReports];
    if (status) filtered = filtered.filter((r) => r.status === status);
    if (priority) filtered = filtered.filter((r) => r.priority === priority);
    if (assignedTo === UNASSIGNED_FILTER) {
      filtered = filtered.filter((r) => !r.assignedTo);
    } else if (assignedTo) {
      filtered = filtered.filter((r) => r.assignedTo === assignedTo);
    }
    if (source) filtered = filtered.filter((r) => r.source === source);

    // Apply limit
    const limited = filtered.slice(0, limit);

    return HttpResponse.json({
      success: true,
      data: limited,
      total: filtered.length,
      page: 1,
      limit,
      totalPages: Math.ceil(filtered.length / limit),
    });
  }),

  http.get('/api/v2/reports/recent', () => {
    return HttpResponse.json({ success: true, reports: [] });
  }),

  http.get('/api/v2/reports/views/counts', () => {
    return HttpResponse.json({
      success: true,
      counts: { assignedToMe: 2, unassigned: 3, open: 7 },
    });
  }),

  http.post('/api/v2/reports/:id/views', () => {
    return HttpResponse.json({ success: true });
  }),

  http.get('/api/v2/reports/:id', ({ params }) => {
    const report = mockReports.find((r) => r.id === params.id);

    if (!report) {
      return HttpResponse.json({ success: false, message: 'Report not found' }, { status: 404 });
    }

    return HttpResponse.json({
      success: true,
      report,
      files: [],
    });
  }),

  http.get('/api/v2/reports/:id/reporter-messages', () => {
    return HttpResponse.json({
      success: true,
      messages: [],
      portal: mockStaffConversationPortal,
    });
  }),

  http.get('/api/v2/reports/:id/history', () => {
    return HttpResponse.json({
      success: true,
      history: [],
    });
  }),

  http.patch('/api/v2/reports/:id', async ({ params, request }) => {
    const report = mockReports.find((r) => r.id === params.id);
    const updates = (await request.json()) as Record<string, unknown>;

    if (!report) {
      return HttpResponse.json({ success: false, message: 'Report not found' }, { status: 404 });
    }

    return HttpResponse.json({
      success: true,
      report: { ...report, ...updates },
    });
  }),

  http.post('/api/v2/reports', async ({ request }) => {
    const formData = await request.formData();
    const dataField = formData.get('data');
    const body = typeof dataField === 'string' ? JSON.parse(dataField) : {};

    return HttpResponse.json(
      {
        success: true,
        report: {
          id: 'report-new',
          source: 'manual',
          title: body.title,
          description: body.description,
          status: 'open',
          priority: body.priority || 'medium',
          projectId: body.projectId,
          assignedTo: body.assignedTo ?? undefined,
          reporterEmail: body.reporterEmail,
          reporterName: body.reporterName,
          createdAt: '2024-01-17T12:00:00Z',
          updatedAt: '2024-01-17T12:00:00Z',
          metadata: {
            url: body.url,
            timestamp: '2024-01-17T12:00:00Z',
            manualContext: {
              channel: body.channel,
              submittedByUserId: 'user-1',
            },
          },
        },
      },
      { status: 201 }
    );
  }),

  http.delete('/api/v2/reports/:id', ({ params }) => {
    const report = mockReports.find((r) => r.id === params.id);

    if (!report) {
      return HttpResponse.json({ success: false, message: 'Report not found' }, { status: 404 });
    }

    return HttpResponse.json({ success: true });
  }),

  // Projects endpoints
  http.get('/api/v2/projects', () => {
    return HttpResponse.json({
      success: true,
      projects: mockProjects,
    });
  }),

  http.get('/api/v2/projects/summaries', () => {
    return HttpResponse.json({
      success: true,
      projects: mockProjects.map(({ id, name, isActive }) => ({ id, name, isActive })),
    });
  }),

  http.post('/api/v2/projects', async ({ request }) => {
    const body = (await request.json()) as { name: string };

    return HttpResponse.json({
      success: true,
      project: {
        id: 'project-new',
        name: body.name,
        apiKey: 'new-api-key-789',
        reportsCount: 0,
        isActive: true,
        position: mockProjects.length,
      },
    });
  }),

  http.get('/api/v2/projects/pinned', () => {
    return HttpResponse.json({ success: true, projects: [] });
  }),

  http.put('/api/v2/projects/pinned/order', () => {
    return HttpResponse.json({ success: true });
  }),

  http.put('/api/v2/projects/:id/pin', () => {
    return HttpResponse.json({ success: true });
  }),

  http.delete('/api/v2/projects/:id/pin', () => {
    return HttpResponse.json({ success: true });
  }),

  http.get('/api/v2/projects/:id', ({ params }) => {
    const project = mockProjects.find((p) => p.id === params.id);

    if (!project) {
      return HttpResponse.json({ success: false, message: 'Project not found' }, { status: 404 });
    }

    return HttpResponse.json({
      success: true,
      project,
    });
  }),

  http.post('/api/v2/projects/:id/regenerate-key', ({ params }) => {
    const project = mockProjects.find((p) => p.id === params.id);

    if (!project) {
      return HttpResponse.json({ success: false, message: 'Project not found' }, { status: 404 });
    }

    return HttpResponse.json({
      success: true,
      project: { ...project, apiKey: 'regenerated-key-xyz' },
    });
  }),

  http.delete('/api/v2/projects/:id', ({ params }) => {
    const project = mockProjects.find((p) => p.id === params.id);

    if (!project) {
      return HttpResponse.json({ success: false, message: 'Project not found' }, { status: 404 });
    }

    return HttpResponse.json({ success: true });
  }),

  // Users endpoints
  http.get('/api/v2/users', () => {
    return HttpResponse.json({
      success: true,
      users: [
        { ...mockUsers.admin, isActive: true },
        { ...mockUsers.viewer, isActive: true },
        { ...mockUsers.pending, isActive: false },
      ],
    });
  }),

  http.get('/api/v2/users/assignable', () => {
    return HttpResponse.json({
      success: true,
      users: [
        { ...mockUsers.admin, isActive: true },
        { ...mockUsers.editor, isActive: true },
        { ...mockUsers.viewer, isActive: true },
      ],
    });
  }),

  http.post('/api/v2/users', async ({ request }) => {
    const body = (await request.json()) as { email: string; name: string; role: string };

    return HttpResponse.json({
      success: true,
      user: {
        id: 'user-new',
        email: body.email,
        name: body.name,
        role: body.role,
        isActive: true,
      },
    });
  }),

  http.post('/api/v2/users/invite', async ({ request }) => {
    const body = (await request.json()) as { email: string; name: string; role: string };

    return HttpResponse.json({
      success: true,
      user: {
        id: 'user-new',
        email: body.email,
        name: body.name,
        role: body.role,
        isActive: false,
        invitationSentAt: new Date().toISOString(),
      },
      message: 'Invitation sent successfully',
    });
  }),

  http.post('/api/v2/users/:id/resend-invitation', ({ params }) => {
    return HttpResponse.json({
      success: true,
      user: {
        id: params.id,
        invitationSentAt: new Date().toISOString(),
      },
      message: 'Invitation resent successfully',
    });
  }),

  http.patch('/api/v2/users/:id', async ({ params, request }) => {
    const updates = (await request.json()) as Record<string, unknown>;

    return HttpResponse.json({
      success: true,
      user: { id: params.id, ...updates },
    });
  }),

  http.delete('/api/v2/users/:id', () => {
    return HttpResponse.json({ success: true });
  }),

  // Stats endpoints
  http.get('/api/v2/stats/dashboard', () => {
    return HttpResponse.json({
      success: true,
      stats: mockStats,
    });
  }),

  http.get('/api/v2/dashboard/overview', () =>
    HttpResponse.json({ success: true, overview: mockDashboardOverview })
  ),
  http.get('/api/v2/dashboard/me', () =>
    HttpResponse.json({ success: true, personal: mockDashboardPersonal })
  ),
  http.get('/api/v2/gamification/me', () =>
    HttpResponse.json({
      success: true,
      gamification: { available: false, canOptOut: false, optedOut: false, active: false },
    })
  ),
  http.get('/api/v2/gamification', () =>
    HttpResponse.json({ success: true, gamification: mockGamificationSettings })
  ),
  http.put('/api/v2/gamification', async ({ request }) => {
    const body = (await request.json()) as { enabled?: boolean };
    return HttpResponse.json({
      success: true,
      gamification: { ...mockGamificationSettings, enabled: body.enabled ?? false },
    });
  }),

  http.get('/api/v2/reports/stats/overview', () => {
    return HttpResponse.json({
      success: true,
      stats: mockStats,
    });
  }),

  // Settings endpoints
  http.get('/api/v2/settings/workflow', () => {
    return HttpResponse.json({
      success: true,
      workflow: DEFAULT_WORKFLOW_SETTINGS,
    });
  }),

  http.get('/api/v2/settings/priorities', () => {
    return HttpResponse.json({
      success: true,
      priorities: DEFAULT_PRIORITY_SETTINGS,
      projectPriorities: {},
    });
  }),

  http.get('/api/v2/settings/categories', () =>
    HttpResponse.json({
      success: true,
      categories: defaultCategorySettings(),
      projectCategories: {},
    })
  ),

  http.get('/api/v2/settings/channels', () => {
    return HttpResponse.json({
      success: true,
      channels: DEFAULT_CHANNEL_SETTINGS,
      projectChannels: {},
    });
  }),

  http.get('/api/v2/settings/address-check', ({ request }) => {
    return HttpResponse.json({
      success: true,
      appUrl: '',
      requestOrigin: new URL(request.url).origin,
      requiredTrustProxy: null,
    });
  }),

  http.get('/api/v2/settings', () => {
    return HttpResponse.json({
      success: true,
      settings: {
        twoFactorPolicy: 'admins',
        passwordPolicy: {
          minLength: 12,
          requireUppercase: true,
          requireLowercase: false,
          requireNumber: true,
          requireSymbol: false,
        },
        appName: 'BugPin',
        appUrl: 'https://bugpin.example.com',
        retentionDays: 90,
        rateLimitPerMinute: 10,
        sessionMaxAgeDays: 7,
        invitationExpirationDays: 7,
        updateCheckEnabled: true,
        privacy: { euPrivacyMode: false },
        diagnostics: {
          activityCapture: true,
          consoleCapture: true,
          networkCapture: true,
          storageKeysCapture: false,
        },
        smtpEnabled: false,
        smtpConfig: {
          host: '',
          port: 587,
          user: '',
          from: '',
        },
        s3Enabled: false,
        s3Config: {
          bucket: '',
          region: '',
          accessKeyId: '',
          secretAccessKey: '',
          endpoint: '',
        },
        widgetLauncherButton: {
          position: 'bottom-right' as const,
          buttonText: null,
          buttonShape: 'round' as const,
          buttonIcon: null,
          buttonIconSize: 24,
          buttonIconStroke: 2,
          buttonOffsetX: 20,
          buttonOffsetY: 20,
          buttonSizeUnit: 'px',
          theme: 'auto' as const,
          enableHoverScaleEffect: true,
          enableQuickActions: false,
          tooltipEnabled: false,
          tooltipText: null,
          lightButtonColor: '#02658D',
          lightTextColor: '#FFFFFF',
          lightButtonHoverColor: '#014A6B',
          lightTextHoverColor: '#FFFFFF',
          darkButtonColor: '#02658D',
          darkTextColor: '#FFFFFF',
          darkButtonHoverColor: '#03789E',
          darkTextHoverColor: '#FFFFFF',
        },
        widgetDialog: {
          lightButtonColor: '#02658D',
          lightTextColor: '#FFFFFF',
          lightButtonHoverColor: '#014A6B',
          lightTextHoverColor: '#FFFFFF',
          darkButtonColor: '#02658D',
          darkTextColor: '#FFFFFF',
          darkButtonHoverColor: '#03789E',
          darkTextHoverColor: '#FFFFFF',
        },
        widgetDialogContent: {
          title: null,
          titlePlaceholder: null,
          descriptionPlaceholder: null,
          submitButtonText: null,
          showPriority: true,
        },
        screenshot: {
          useScreenCaptureAPI: false,
          maxScreenshotSize: 5,
          maxImageUploadSizeMb: 10,
          maxVideoUploadSizeMb: 50,
          maxVideoUploadMbPerDay: 2048,
          enableScreenRecording: false,
          enableLiveAnnotation: true,
          liveAnnotationSelectorAttributes: ['data-testid', 'data-cy', 'data-test', 'data-qa'],
          allowRecordingMicrophone: false,
          maxRecordingDurationSeconds: 180,
          recordingQuality: 'standard',
        },
        notifications: {
          emailEnabled: false,
          notifyOnNewReport: true,
          notifyOnStatusChange: true,
          notifyOnPriorityChange: false,
          notifyOnAssignment: true,
          notifyOnDeletion: true,
          notifyOnNewFeedback: false,
          notifyOnReporterReply: true,
        },
        branding: {
          primaryColor: '#02658D',
          logoLightUrl: null,
          logoDarkUrl: null,
          iconLightUrl: null,
          iconDarkUrl: null,
          faviconLightVersion: '/favicon-light.svg',
          faviconDarkVersion: '/favicon-dark.svg',
        },
        consoleButton: {
          lightButtonColor: '#02658D',
          lightTextColor: '#FFFFFF',
          lightButtonHoverColor: '#014A6B',
          lightTextHoverColor: '#FFFFFF',
          darkButtonColor: '#02658D',
          darkTextColor: '#FFFFFF',
          darkButtonHoverColor: '#03789E',
          darkTextHoverColor: '#FFFFFF',
        },
        workflow: DEFAULT_WORKFLOW_SETTINGS,
        priorities: DEFAULT_PRIORITY_SETTINGS,
        channels: DEFAULT_CHANNEL_SETTINGS,
      },
    });
  }),

  http.put('/api/v2/settings', async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;

    return HttpResponse.json({
      success: true,
      settings: body,
    });
  }),

  // Version / update-check endpoint
  http.get('/api/v2/version', () => {
    return HttpResponse.json({
      success: true,
      current: '1.0.6',
      latest: null,
      updateAvailable: false,
      releaseUrl: null,
      publishedAt: null,
      lastCheckedAt: null,
      checkEnabled: true,
    });
  }),

  // Storage stats
  http.get('/api/v2/storage/stats', () => {
    return HttpResponse.json({
      success: true,
      stats: {
        totalSize: 1024 * 1024 * 100, // 100 MB
        filesCount: 42,
        reportsCount: 15,
      },
    });
  }),

  // Password change
  http.post('/api/v2/auth/change-password', async ({ request }) => {
    const body = (await request.json()) as { currentPassword: string; newPassword: string };

    if (body.currentPassword === 'wrongpassword') {
      return HttpResponse.json(
        { success: false, message: 'Current password is incorrect' },
        { status: 400 }
      );
    }

    return HttpResponse.json({ success: true });
  }),

  // Two-factor setup steps that require the current password
  http.post('/api/v2/auth/two-factor/totp/setup', async ({ request }) => {
    const body = (await request.json()) as { password?: string };
    if (!body.password) {
      return HttpResponse.json(
        { success: false, error: 'VALIDATION_ERROR', message: 'Password is required' },
        { status: 400 }
      );
    }
    if (body.password !== 'password123') {
      return HttpResponse.json(
        { success: false, error: 'INVALID_PASSWORD', message: 'Password is incorrect' },
        { status: 400 }
      );
    }
    return HttpResponse.json({
      success: true,
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/BugPin:admin%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=BugPin',
    });
  }),

  http.post('/api/v2/auth/passkeys/register/options', async ({ request }) => {
    const body = (await request.json()) as { password?: string };
    if (!body.password) {
      return HttpResponse.json(
        { success: false, error: 'VALIDATION_ERROR', message: 'Password is required' },
        { status: 400 }
      );
    }
    if (body.password !== 'password123') {
      return HttpResponse.json(
        { success: false, error: 'INVALID_PASSWORD', message: 'Password is incorrect' },
        { status: 400 }
      );
    }
    return HttpResponse.json({
      success: true,
      options: {
        rp: { name: 'BugPin', id: 'localhost' },
        user: { id: 'dXNlci0x', name: 'admin@example.com', displayName: 'Admin User' },
        challenge: 'Y2hhbGxlbmdl',
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      },
    });
  }),

  // License endpoints
  http.get('/api/v2/license/features', () => {
    return HttpResponse.json({
      success: true,
      features: {
        's3-storage': true,
        'custom-branding': true,
        webhooks: true,
        'api-access': true,
        'custom-templates': true,
        'white-label': true,
      },
    });
  }),

  // Integrations endpoints
  http.get('/api/v2/integrations', ({ request }) => {
    const url = new URL(request.url);
    const projectId = url.searchParams.get('projectId');

    if (!projectId) {
      return HttpResponse.json(
        { success: false, error: 'MISSING_PROJECT_ID', message: 'Project ID is required' },
        { status: 400 }
      );
    }

    return HttpResponse.json({
      success: true,
      data: mockIntegrations.filter((i) => i.projectId === projectId),
    });
  }),

  http.get('/api/v2/integrations/:id', ({ params }) => {
    const integration = mockIntegrations.find((i) => i.id === params.id);

    if (!integration) {
      return HttpResponse.json(
        { success: false, error: 'NOT_FOUND', message: 'Integration not found' },
        { status: 404 }
      );
    }

    return HttpResponse.json({
      success: true,
      integration,
    });
  }),

  http.post('/api/v2/integrations/:id/sync-mode', async ({ request }) => {
    const body = (await request.json()) as { syncMode: 'manual' | 'automatic' };

    return HttpResponse.json({
      success: true,
      syncMode: body.syncMode,
      unsyncedCount: body.syncMode === 'automatic' ? 3 : 0,
    });
  }),

  http.get('/api/v2/integrations/:id/sync-status', ({ params }) => {
    const integration = mockIntegrations.find((i) => i.id === params.id);

    if (!integration) {
      return HttpResponse.json(
        { success: false, error: 'NOT_FOUND', message: 'Integration not found' },
        { status: 404 }
      );
    }

    return HttpResponse.json({
      success: true,
      syncMode: 'manual',
      unsyncedCount: 5,
      queueLength: 0,
      processing: false,
    });
  }),

  http.post('/api/v2/integrations/:id/sync-existing', async ({ request }) => {
    const body = (await request.json()) as { reportIds: string[] | 'all' };
    const count = body.reportIds === 'all' ? 5 : body.reportIds.length;

    return HttpResponse.json({
      success: true,
      message: `Queued ${count} reports for sync`,
      queued: count,
    });
  }),

  http.post('/api/v2/reports/:id/retry-sync', () => {
    return HttpResponse.json({
      success: true,
      message: 'Report queued for sync',
    });
  }),
];

// Mock integrations data
const mockIntegrations = [
  {
    id: 'integration-1',
    projectId: 'project-1',
    type: 'github' as const,
    name: 'Main Repo',
    isActive: true,
    config: {
      owner: 'testorg',
      repo: 'testrepo',
      accessToken: '***',
      syncMode: 'manual' as const,
    },
    createdAt: '2024-01-10T10:00:00Z',
    updatedAt: '2024-01-10T10:00:00Z',
  },
  {
    id: 'integration-2',
    projectId: 'project-1',
    type: 'github' as const,
    name: 'Auto Sync Repo',
    isActive: true,
    config: {
      owner: 'testorg',
      repo: 'autorepo',
      accessToken: '***',
      syncMode: 'automatic' as const,
    },
    createdAt: '2024-01-12T10:00:00Z',
    updatedAt: '2024-01-12T10:00:00Z',
  },
];
