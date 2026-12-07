import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { ScrollArea } from '../components/ui/scroll-area';
import { cn } from '../lib/utils';
import { apiUrl } from '../api/base';
import { useTheme } from '../contexts/ThemeContext';
import { Spinner } from '../components/ui/spinner';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { Progress } from '../components/ui/progress';
import {
  Moon,
  Sun,
  LayoutDashboard,
  TrendingUp,
  FileText,
  Users,
  FolderOpen,
  Settings,
  Bug,
  MessageSquare,
  BookOpen,
} from 'lucide-react';
import { LiveAnnotationFixtures } from './TestWidgetLiveAnnotationFixtures';

const STORAGE_KEY = 'bugpin_test_api_key';
const REPORTER_NAME_STORAGE_KEY = 'bugpin_test_reporter_name';
const REPORTER_EMAIL_STORAGE_KEY = 'bugpin_test_reporter_email';
const REPORTER_LOGGED_OUT_STORAGE_KEY = 'bugpin_test_reporter_logged_out';
const TEST_REPORTER = {
  name: 'Widget Test User',
  email: 'widget-test@example.com',
};

const LOCALE_OPTIONS: { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'de', label: 'Deutsch' },
  { code: 'fr', label: 'Français' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'es', label: 'Español' },
  { code: 'it', label: 'Italiano' },
  { code: 'ja', label: '日本語 (JP)' },
  { code: 'pt-BR', label: 'Português (BR)' },
  { code: 'zh', label: '中文 (简体) (CN)' },
];

declare global {
  interface Window {
    BugPin?: {
      setLanguage?: (code: string) => string | null;
      getLanguage?: () => string;
    };
  }
}

const STATS = [
  { label: 'Total Revenue', value: '$45,231', change: '+12.5%', positive: true },
  { label: 'Active Users', value: '2,847', change: '+8.3%', positive: true },
  { label: 'Conversion Rate', value: '3.24%', change: '-2.1%', positive: false },
  { label: 'Avg. Session', value: '4m 32s', change: '+5.7%', positive: true },
];

const TRANSACTIONS = [
  {
    id: '#TXN-001',
    customer: 'John Smith',
    date: '2026-01-07',
    amount: '$249.99',
    status: 'Completed',
  },
  {
    id: '#TXN-002',
    customer: 'Sarah Johnson',
    date: '2026-01-07',
    amount: '$149.50',
    status: 'Completed',
  },
  {
    id: '#TXN-003',
    customer: 'Michael Chen',
    date: '2026-01-06',
    amount: '$599.00',
    status: 'Pending',
  },
  {
    id: '#TXN-004',
    customer: 'Emily Davis',
    date: '2026-01-06',
    amount: '$89.99',
    status: 'Failed',
  },
  {
    id: '#TXN-005',
    customer: 'David Wilson',
    date: '2026-01-05',
    amount: '$399.99',
    status: 'Completed',
  },
];

const PROJECTS = [
  { name: 'Website Redesign', progress: 85, color: 'bg-slate-300 dark:bg-slate-600' },
  { name: 'Mobile App Development', progress: 62, color: 'bg-slate-300 dark:bg-slate-600' },
  { name: 'API Integration', progress: 45, color: 'bg-slate-300 dark:bg-slate-600' },
  { name: 'Database Migration', progress: 28, color: 'bg-slate-300 dark:bg-slate-600' },
];

const CHART_BARS = [
  { height: 65, color: 'bg-slate-300 dark:bg-slate-600' },
  { height: 85, color: 'bg-slate-400 dark:bg-slate-500' },
  { height: 75, color: 'bg-slate-500 dark:bg-slate-400' },
  { height: 90, color: 'bg-slate-600 dark:bg-slate-300' },
  { height: 70, color: 'bg-slate-300 dark:bg-slate-600' },
  { height: 95, color: 'bg-slate-400 dark:bg-slate-500' },
  { height: 80, color: 'bg-slate-500 dark:bg-slate-400' },
];

const CHART_LEGEND = [
  { label: 'Jan - Mar', color: 'bg-slate-300 dark:bg-slate-600' },
  { label: 'Apr - Jun', color: 'bg-slate-400 dark:bg-slate-500' },
  { label: 'Jul - Sep', color: 'bg-slate-500 dark:bg-slate-400' },
  { label: 'Oct - Dec', color: 'bg-slate-600 dark:bg-slate-300' },
];

const NAV_SECTIONS = [
  {
    title: 'Main',
    items: [
      { icon: LayoutDashboard, label: 'Dashboard', active: true },
      { icon: TrendingUp, label: 'Analytics' },
      { icon: FileText, label: 'Reports' },
    ],
  },
  {
    title: 'Management',
    items: [
      { icon: Users, label: 'Users' },
      { icon: FolderOpen, label: 'Projects' },
      { icon: Settings, label: 'Settings' },
    ],
  },
  {
    title: 'Support',
    items: [
      { icon: Bug, label: 'Bug Reports' },
      { icon: MessageSquare, label: 'Feedback' },
      { icon: BookOpen, label: 'Documentation' },
    ],
  },
];

function getStatusBadgeClasses(status: string): string {
  switch (status) {
    case 'Completed':
      return 'bg-success/10 text-success';
    case 'Pending':
      return 'bg-warning/10 text-warning';
    case 'Failed':
      return 'bg-destructive/10 text-destructive';
    default:
      return 'bg-gray-100 text-gray-700 dark:bg-gray-900/50 dark:text-gray-400';
  }
}

function MainScroll({ windowScroll, children }: { windowScroll: boolean; children: ReactNode }) {
  if (windowScroll) return <div className="p-8">{children}</div>;
  return (
    <ScrollArea className="flex-1" contentClassName="p-8" data-qa-scroll-container>
      {children}
    </ScrollArea>
  );
}

export function TestWidgetPage() {
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [showReporterModal, setShowReporterModal] = useState(false);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [screenshotMode, setScreenshotMode] = useState(false);
  const [widgetLocale, setWidgetLocale] = useState('en');
  const [reporter] = useState(() => ({
    name: localStorage.getItem(REPORTER_NAME_STORAGE_KEY) ?? TEST_REPORTER.name,
    email: localStorage.getItem(REPORTER_EMAIL_STORAGE_KEY) ?? TEST_REPORTER.email,
  }));
  const [reporterNameInput, setReporterNameInput] = useState(reporter.name);
  const [reporterEmailInput, setReporterEmailInput] = useState(reporter.email);
  const [reporterLoggedIn] = useState(
    () => localStorage.getItem(REPORTER_LOGGED_OUT_STORAGE_KEY) !== 'true'
  );

  const { resolvedTheme, setTheme } = useTheme();
  // Live annotation QA: let the window scroll instead of the inner area, and set a root zoom.
  const [qaPage] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return { windowScroll: params.get('layout') === 'window', zoom: params.get('zoom') };
  });

  useEffect(() => {
    if (!qaPage.zoom) return;
    const root = document.documentElement;
    root.style.zoom = qaPage.zoom;
    return () => {
      root.style.zoom = '';
    };
  }, [qaPage.zoom]);

  // Get API key from URL params or localStorage
  const getApiKey = useCallback(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlKey = urlParams.get('apiKey');
    if (urlKey) {
      localStorage.setItem(STORAGE_KEY, urlKey);
      return urlKey;
    }
    return localStorage.getItem(STORAGE_KEY);
  }, []);

  // Initialize API key on mount
  useEffect(() => {
    const key = getApiKey();
    if (key) {
      setApiKey(key);
    } else {
      setShowApiKeyModal(true);
    }
    setIsInitialLoad(false);
  }, [getApiKey]);

  // Load widget script when API key is available
  useEffect(() => {
    if (!apiKey) return;

    // Check if widget script already exists
    const existingScript = document.querySelector('script[data-api-key]');
    if (existingScript) {
      existingScript.remove();
    }

    const script = document.createElement('script');
    script.src = '/widget.js?v=' + Date.now();
    script.setAttribute('data-api-key', apiKey);
    if (reporterLoggedIn) {
      script.setAttribute('data-reporter-name', reporter.name);
      script.setAttribute('data-reporter-email', reporter.email);
    }
    document.body.appendChild(script);

    // Set up test storage data for Storage Keys demo
    localStorage.setItem('bugpin_test_user_prefs', 'dark_mode');
    localStorage.setItem('bugpin_test_cart_items', '3');
    sessionStorage.setItem('bugpin_test_session_id', 'sess_abc123');
    sessionStorage.setItem('bugpin_test_last_page', '/dashboard');
    document.cookie = 'bugpin_test_cookie=demo_value; path=/';
    document.cookie = 'bugpin_test_theme=dark; path=/';

    // Simulate errors after widget loads to test automatic capture
    // Use window.fetch explicitly to ensure it uses the patched version
    const timer = setTimeout(() => {
      console.error('Auto-captured error: Something went wrong on page load!');
      console.warn('Auto-captured warning: Deprecated API usage detected');
      window.fetch(apiUrl('/does-not-exist-auto-test'));
    }, 2000);

    return () => {
      clearTimeout(timer);
      const scriptToRemove = document.querySelector('script[data-api-key]');
      if (scriptToRemove) {
        scriptToRemove.remove();
      }
    };
  }, [apiKey, reporter.email, reporter.name, reporterLoggedIn]);

  const handleSaveApiKey = () => {
    const trimmedKey = apiKeyInput.trim();

    if (!trimmedKey) {
      alert('Please enter an API key');
      return;
    }

    if (!trimmedKey.startsWith('proj_')) {
      alert('API key should start with "proj_"');
      return;
    }

    localStorage.setItem(STORAGE_KEY, trimmedKey);
    const url = new URL(window.location.href);
    url.searchParams.delete('apiKey');
    window.history.replaceState(window.history.state, '', url);
    window.location.reload();
  };

  const handleChangeApiKey = () => {
    setApiKeyInput(apiKey || '');
    setShowApiKeyModal(true);
  };

  const handleCancelApiKeyChange = () => {
    // Only allow cancel if we already have an API key
    if (apiKey) {
      setShowApiKeyModal(false);
      setApiKeyInput('');
    }
  };

  const handleSaveReporter = () => {
    localStorage.setItem(REPORTER_NAME_STORAGE_KEY, reporterNameInput);
    localStorage.setItem(REPORTER_EMAIL_STORAGE_KEY, reporterEmailInput);
    localStorage.removeItem(REPORTER_LOGGED_OUT_STORAGE_KEY);
    window.location.reload();
  };

  const handleToggleReporter = () => {
    if (reporterLoggedIn) {
      localStorage.setItem(REPORTER_LOGGED_OUT_STORAGE_KEY, 'true');
    } else {
      localStorage.removeItem(REPORTER_LOGGED_OUT_STORAGE_KEY);
    }
    window.location.reload();
  };

  const toggleTheme = () => {
    setTheme(resolvedTheme === 'light' ? 'dark' : 'light');
  };

  const handleSetWidgetLanguage = (code: string) => {
    setWidgetLocale(code);
    window.BugPin?.setLanguage?.(code);
  };

  // Don't render until we've checked for API key
  if (isInitialLoad) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-background">
        <Spinner size="lg" className="text-primary" />
      </div>
    );
  }

  // Screenshot mode - white background with toggle button at the bottom (scroll to see it)
  if (screenshotMode) {
    return (
      <div className="min-h-[200vh] bg-white">
        <div className="h-screen" /> {/* Empty space for clean screenshot area */}
        <div className="flex justify-center py-8">
          <Button
            variant="outline"
            size="sm"
            className="bg-white shadow-lg"
            onClick={() => setScreenshotMode(false)}
          >
            Exit Screenshot Mode
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex flex-col bg-muted/50',
        qaPage.windowScroll ? 'min-h-screen' : 'fixed inset-0'
      )}
    >
      {/* API Key Modal */}
      <Dialog
        open={showApiKeyModal}
        onOpenChange={(open) => !open && apiKey && setShowApiKeyModal(false)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Enter API Key</DialogTitle>
            <DialogDescription>
              Please enter your BugPin project API key to test the widget. You can find this in your
              project details.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Input
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="proj_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
              className="font-mono"
              onKeyDown={(e) => e.key === 'Enter' && handleSaveApiKey()}
            />
          </div>
          <DialogFooter>
            {apiKey && (
              <Button variant="secondary" onClick={handleCancelApiKeyChange}>
                Cancel
              </Button>
            )}
            <Button onClick={handleSaveApiKey}>Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showReporterModal} onOpenChange={setShowReporterModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Test reporter</DialogTitle>
            <DialogDescription>
              Set the identity passed to the widget, or use logged-out mode to omit it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="test-reporter-name">Name</Label>
              <Input
                id="test-reporter-name"
                value={reporterNameInput}
                onChange={(event) => setReporterNameInput(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="test-reporter-email">Email</Label>
              <Input
                id="test-reporter-email"
                type="email"
                value={reporterEmailInput}
                onChange={(event) => setReporterEmailInput(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setShowReporterModal(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveReporter}>Apply and reload</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* API Key Notice Banner */}
      {apiKey && (
        <div className="flex-shrink-0 bg-primary px-5 py-3 text-center text-sm text-primary-foreground">
          API key:{' '}
          <code className="bg-primary-foreground/15 px-1.5 py-0.5 rounded font-mono text-xs">
            {apiKey}
          </code>
          <Button
            variant="outline"
            size="sm"
            className="ml-3 h-7 bg-primary-foreground/10 border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/20 hover:text-primary-foreground"
            onClick={handleChangeApiKey}
          >
            Change
          </Button>
          <span className="ml-3">
            Test reporter:{' '}
            <code className="bg-primary-foreground/15 px-1.5 py-0.5 rounded font-mono text-xs">
              {reporterLoggedIn ? `${reporter.name} · ${reporter.email}` : 'Logged out'}
            </code>
          </span>
          <Button
            variant="outline"
            size="sm"
            className="ml-3 h-7 bg-primary-foreground/10 border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/20 hover:text-primary-foreground"
            onClick={() => setShowReporterModal(true)}
          >
            Edit reporter
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="ml-2 h-7 bg-primary-foreground/10 border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/20 hover:text-primary-foreground"
            onClick={handleToggleReporter}
          >
            {reporterLoggedIn ? 'Test logged out' : 'Use reporter'}
          </Button>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        {/* Sidebar */}
        <aside className="w-64 flex-shrink-0 bg-zinc-800 dark:bg-zinc-900 text-white overflow-y-auto">
          <div className="px-5 py-5 border-b border-zinc-700">
            <div className="flex items-center gap-3">
              <img src="/branding/dark/logo-dark.svg" alt="BugPin" className="h-7 w-auto" />
            </div>
            <div className="text-xs text-zinc-400 mt-1">Widget Testing Dashboard</div>
          </div>

          <nav className="py-5">
            {NAV_SECTIONS.map((section) => (
              <div key={section.title} className="mb-6">
                <div className="mb-2 px-5 text-2xs font-semibold uppercase text-zinc-500">
                  {section.title}
                </div>
                {section.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.label}
                      className={cn(
                        'flex cursor-pointer items-center gap-3 px-5 py-3 transition-colors hover:bg-zinc-700',
                        item.active && 'bg-zinc-700 shadow-[inset_3px_0_0_var(--primary)]'
                      )}
                    >
                      <Icon className="w-5 h-5" />
                      <span>{item.label}</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        {/* Main Content */}
        <main className="flex-1 flex flex-col min-h-0">
          {/* Header */}
          <header className="bg-background border-b px-8 h-16 flex items-center justify-between flex-shrink-0">
            <h1 className="text-xl font-semibold">Dashboard Overview</h1>
            <div className="flex items-center gap-2">
              <Label htmlFor="widget-language" className="text-xs text-muted-foreground mr-1">
                Widget language
              </Label>
              <Select value={widgetLocale} onValueChange={handleSetWidgetLanguage}>
                <SelectTrigger id="widget-language" className="h-9 w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LOCALE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.code} value={opt.code}>
                      {opt.code} — {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" onClick={toggleTheme}>
                {resolvedTheme === 'light' ? (
                  <>
                    <Moon className="h-4 w-4 mr-2" />
                    Dark Mode
                  </>
                ) : (
                  <>
                    <Sun className="h-4 w-4 mr-2" />
                    Light Mode
                  </>
                )}
              </Button>
            </div>
          </header>

          {/* Scrollable Content Area */}
          <MainScroll windowScroll={qaPage.windowScroll}>
            {/* Stats Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-8">
              {STATS.map((stat) => (
                <Card key={stat.label}>
                  <CardContent className="p-6">
                    <div className="text-sm text-muted-foreground mb-2">{stat.label}</div>
                    <div className="text-3xl font-bold mb-2">{stat.value}</div>
                    <div
                      className={cn(
                        'text-sm flex items-center gap-1',
                        stat.positive ? 'text-success' : 'text-destructive'
                      )}
                    >
                      {stat.positive ? '↑' : '↓'} {stat.change} from last month
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Monthly Performance Chart */}
            <Card className="mb-5">
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle>Monthly Performance</CardTitle>
                <Button variant="secondary">Export Data</Button>
              </CardHeader>
              <CardContent>
                <div className="h-64 bg-muted/50 rounded-lg flex items-end gap-2 p-5">
                  {CHART_BARS.map((bar, index) => (
                    <div
                      key={index}
                      className={cn(
                        'flex-1',
                        bar.color,
                        'rounded-t transition-all hover:opacity-80'
                      )}
                      style={{ height: `${bar.height}%` }}
                    />
                  ))}
                </div>
                <div className="flex gap-5 mt-4 flex-wrap">
                  {CHART_LEGEND.map((item) => (
                    <div key={item.label} className="flex items-center gap-2 text-sm">
                      <div className={cn('w-4 h-4 rounded', item.color)} />
                      <span>{item.label}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Recent Transactions Table */}
            <Card className="mb-5">
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle>Recent Transactions</CardTitle>
                <Button variant="secondary">View All</Button>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Transaction ID</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Amount</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {TRANSACTIONS.map((txn) => (
                      <TableRow key={txn.id}>
                        <TableCell className="font-medium">{txn.id}</TableCell>
                        <TableCell>{txn.customer}</TableCell>
                        <TableCell>{txn.date}</TableCell>
                        <TableCell>{txn.amount}</TableCell>
                        <TableCell>
                          <span
                            className={cn(
                              'px-3 py-1 rounded-full text-xs font-semibold',
                              getStatusBadgeClasses(txn.status)
                            )}
                          >
                            {txn.status}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            {/* Project Progress */}
            <Card className="mb-5">
              <CardHeader>
                <CardTitle>Project Progress</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {PROJECTS.map((project) => (
                  <div key={project.name}>
                    <div className="flex justify-between mb-2">
                      <span>{project.name}</span>
                      <span className="text-muted-foreground">{project.progress}%</span>
                    </div>
                    <Progress value={project.progress} className={project.color} />
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Error Testing */}
            <Card className="mb-5 border-dashed border-2 border-slate-200 dark:border-slate-700">
              <CardHeader>
                <CardTitle className="text-slate-700 dark:text-slate-300">
                  Error Capture Testing
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Click these buttons to generate errors that will be captured in bug reports.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => console.error('Test error: Something went wrong!')}
                  >
                    Trigger Console Error
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => console.warn('Test warning: Deprecated API usage detected')}
                  >
                    Trigger Console Warning
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => window.fetch(apiUrl('/non-existent-endpoint-404'))}
                  >
                    Trigger 404 Error
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      // @ts-expect-error intentional error for testing
                      undefinedFunction();
                    }}
                  >
                    Trigger JS Error
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* User Activity Tracking Demo */}
            <Card className="mb-5 border-dashed border-2 border-slate-200 dark:border-slate-700">
              <CardHeader>
                <CardTitle className="text-slate-700 dark:text-slate-300">
                  User Activity Tracking Demo
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Click these elements to generate activity trail entries. All clicks are tracked
                  and will appear in the bug report.
                </p>

                {/* Action Buttons */}
                <div>
                  <Label className="text-xs uppercase text-muted-foreground mb-2 block">
                    Action Buttons
                  </Label>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => alert('Save clicked!')}>
                      Save Changes
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => alert('Cancel clicked!')}>
                      Cancel
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => alert('Settings clicked!')}>
                      Open Settings
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => alert('Help clicked!')}>
                      Get Help
                    </Button>
                  </div>
                </div>

                {/* Links */}
                <div>
                  <Label className="text-xs uppercase text-muted-foreground mb-2 block">
                    Navigation Links
                  </Label>
                  <div className="flex flex-wrap gap-4">
                    <a
                      href="#dashboard"
                      className="text-primary hover:underline"
                      onClick={(e) => {
                        e.preventDefault();
                        history.pushState({}, '', '#dashboard');
                      }}
                    >
                      Dashboard
                    </a>
                    <a
                      href="#settings"
                      className="text-primary hover:underline"
                      onClick={(e) => {
                        e.preventDefault();
                        history.pushState({}, '', '#settings');
                      }}
                    >
                      Settings
                    </a>
                    <a
                      href="#profile"
                      className="text-primary hover:underline"
                      onClick={(e) => {
                        e.preventDefault();
                        history.pushState({}, '', '#profile');
                      }}
                    >
                      Profile
                    </a>
                    <a
                      href="https://example.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline"
                    >
                      External Link
                    </a>
                  </div>
                </div>

                {/* Form Inputs */}
                <div>
                  <Label className="text-xs uppercase text-muted-foreground mb-2 block">
                    Form Interactions
                  </Label>
                  <div className="flex flex-wrap gap-3 items-center">
                    <Input placeholder="Click to focus..." className="w-48" name="demo_input" />
                    <Select>
                      <SelectTrigger className="w-40">
                        <SelectValue placeholder="Select option" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="opt1">Option 1</SelectItem>
                        <SelectItem value="opt2">Option 2</SelectItem>
                        <SelectItem value="opt3">Option 3</SelectItem>
                      </SelectContent>
                    </Select>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" className="rounded accent-primary" />
                      <span className="text-sm">Checkbox</span>
                    </label>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Storage Keys Demo */}
            <Card className="mb-5 border-dashed border-2 border-slate-200 dark:border-slate-700">
              <CardHeader>
                <CardTitle className="text-slate-700 dark:text-slate-300">
                  Storage Keys Demo
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Test storage data has been automatically set. These keys will appear in bug
                  reports.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-3 bg-muted rounded-lg">
                    <Label className="text-xs uppercase text-muted-foreground mb-2 block">
                      Cookies
                    </Label>
                    <div className="space-y-1 text-sm font-mono">
                      <div>bugpin_test_cookie</div>
                      <div>bugpin_test_theme</div>
                    </div>
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <Label className="text-xs uppercase text-muted-foreground mb-2 block">
                      LocalStorage
                    </Label>
                    <div className="space-y-1 text-sm font-mono">
                      <div>bugpin_test_user_prefs</div>
                      <div>bugpin_test_cart_items</div>
                    </div>
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <Label className="text-xs uppercase text-muted-foreground mb-2 block">
                      SessionStorage
                    </Label>
                    <div className="space-y-1 text-sm font-mono">
                      <div>bugpin_test_session_id</div>
                      <div>bugpin_test_last_page</div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      localStorage.setItem('bugpin_dynamic_key_' + Date.now(), 'value');
                      alert('New localStorage key added!');
                    }}
                  >
                    Add LocalStorage Key
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      sessionStorage.setItem('bugpin_dynamic_session_' + Date.now(), 'value');
                      alert('New sessionStorage key added!');
                    }}
                  >
                    Add SessionStorage Key
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      document.cookie = `bugpin_dynamic_${Date.now()}=value; path=/`;
                      alert('New cookie added!');
                    }}
                  >
                    Add Cookie
                  </Button>
                </div>
              </CardContent>
            </Card>

            <LiveAnnotationFixtures />

            {/* Screenshot Mode Toggle */}
            <div className="flex justify-center py-8">
              <Button
                variant="outline"
                size="lg"
                className="border-dashed border-2"
                onClick={() => setScreenshotMode(true)}
              >
                Enter Screenshot Mode (White Background)
              </Button>
            </div>
          </MainScroll>
        </main>
      </div>
    </div>
  );
}
