import { describe, it, expect, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { toCategoryCatalog } from '@shared/categories';
import {
  defaultWidgetProfileConfig,
  enabledPurposes,
  widgetProfileUsage,
  type UpdateWidgetProfile,
  type WidgetProfile,
  type WidgetProfileSummary,
} from '@shared/widget-profiles';
import { resolveDialogContentPreview } from '../../../src/components/WidgetDialogContentForm';
import { server } from '../../mocks/server';
import { renderWithProviders, screen, userEvent, waitFor, within } from '../../utils';
import {
  ProfileEditor,
  DefaultProfileRedirect,
} from '../../../src/pages/widget/profiles/ProfileEditor';
import { ProjectWidgetTab } from '../../../src/pages/widget/profiles/ProjectWidgetTab';
import { ProfilesLibrary } from '../../../src/pages/widget/profiles/ProfilesLibrary';
import { profilesPath } from '../../../src/pages/widget/profiles/ProfileControls';
import { mockSettingsServer } from '../settings/settingsServer';

function Current() {
  const { pathname, search, hash } = useLocation();
  return <output aria-label="Path">{pathname + search + hash}</output>;
}
async function nameInput(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Profile actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
  return screen.getByLabelText('Profile name');
}

it('edits the profile name in place and restores it with Escape', async () => {
  const { render } = fixture();
  const user = render();
  const input = await nameInput(user);
  expect(input).toHaveFocus();
  await user.type(input, ' draft{Escape}');
  expect(await screen.findByRole('heading', { name: 'Support' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Profile actions' })).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Install snippet' })).toBeNull();
});

function fixture() {
  mockSettingsServer({ privacy: { euPrivacyMode: true } });
  const projects = [
    {
      id: 'p1',
      name: 'Shop',
      widgetProfileId: null as string | null,
      apiKey: 'shop-key',
      settings: {},
    },
    { id: 'p2', name: 'Store', widgetProfileId: 'main', apiKey: 'store-key', settings: {} },
  ];
  const main: WidgetProfile = {
    id: 'main',
    name: 'Support',
    createdFromProjectId: null,
    isDefault: true,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-02',
    config: defaultWidgetProfileConfig(['reports', 'feedback']),
  };
  const other: WidgetProfile = {
    ...main,
    id: 'other',
    isDefault: false,
    name: 'Product',
    config: defaultWidgetProfileConfig(['feedback']),
  };
  const profiles = [main, other];
  const deletedPinNames: string[] = [];
  const catalog = toCategoryCatalog();
  const shop = toCategoryCatalog();
  shop.categories.push({
    ...shop.categories[0],
    id: 'shop',
    preset: 'custom',
    label: 'Shop issue',
  });
  main.config.reports.forms.categoryIds.push('shop');
  main.config.reports.forms.defaultCategoryId = 'shop';
  const writes: UpdateWidgetProfile[] = [];
  const assignments: unknown[] = [];
  const creates: unknown[] = [];
  function summarize(p: WidgetProfile): WidgetProfileSummary {
    const { config, ...meta } = p;
    return {
      ...meta,
      usage: widgetProfileUsage(p, projects),
      deletedPinNames: p.id === 'other' ? deletedPinNames : [],
      enabledPurposes: enabledPurposes(config),
      launcherMode: config.launcherMode,
      combinedLauncher: config.combinedLauncher,
      reports: config.reports,
      feedback: config.feedback,
      invitationsEnabled: false,
    };
  }
  server.use(
    http.get('/api/v2/settings/categories', () =>
      HttpResponse.json({ categories: catalog, projectCategories: { p1: shop } })
    ),
    http.get('/api/v2/projects/summaries', () => HttpResponse.json({ projects })),
    http.get('/api/v2/projects/p1', () => HttpResponse.json({ project: projects[0] })),
    http.get('/api/v2/widget-profiles', () =>
      HttpResponse.json({ profiles: profiles.map(summarize) })
    ),
    http.get('/api/v2/widget-profiles/:id', ({ params }) =>
      HttpResponse.json({ profile: profiles.find((p) => p.id === params.id) })
    ),
    http.put('/api/v2/widget-profiles/main', async ({ request }) => {
      const body = (await request.json()) as UpdateWidgetProfile;
      writes.push(body);
      Object.assign(main, { name: body.name, config: body.config, updatedAt: '2026-01-03' });
      return HttpResponse.json({ profile: main });
    }),
    http.put('/api/v2/projects/p1/widget-profile', async ({ request }) => {
      const body = (await request.json()) as { profileId: string | null };
      assignments.push(body);
      projects[0].widgetProfileId = body.profileId;
      return HttpResponse.json({ project: projects[0] });
    }),
    http.post('/api/v2/widget-profiles', async ({ request }) => {
      const body = (await request.json()) as { name: string; assignToProjectId?: string };
      creates.push(body);
      const created = { ...other, name: body.name, id: 'created' };
      profiles.push(created);
      if (body.assignToProjectId) projects[0].widgetProfileId = created.id;
      return HttpResponse.json({ profile: created });
    })
  );
  function render(entry = profilesPath + '/main') {
    renderWithProviders(
      <>
        <Routes>
          <Route path={profilesPath} element={<ProfilesLibrary />} />
          <Route path={profilesPath + '/:profileId/:tab?'} element={<ProfileEditor />} />
          <Route path="/settings/widget-defaults/:tab" element={<DefaultProfileRedirect />} />
          <Route
            path="/projects/p1"
            element={
              <>
                <Link to="?tab=reports">Project reports</Link>
                <ProjectWidgetTab projectId="p1" />
              </>
            }
          />
        </Routes>
        <Current />
      </>,
      { initialEntries: [entry] }
    );
    return userEvent.setup();
  }
  return {
    render,
    projects,
    profiles,
    main,
    other,
    shop,
    writes,
    assignments,
    creates,
    deletedPinNames,
  };
}

describe('Widget profiles', () => {
  it('keeps the default first and places the Feedback card before combined profiles', async () => {
    const { render, profiles, main, other } = fixture();
    profiles.splice(1, 0, { ...main, id: 'combined', name: 'Both', isDefault: false });
    other.name = 'Feedback';
    render(profilesPath);
    const previews = await screen.findAllByRole('group', { name: / preview$/ });
    expect(previews.map((item) => item.getAttribute('aria-label'))).toEqual([
      'Support preview',
      'Feedback preview',
      'Both preview',
    ]);
    const launcher = within(previews[1]).getByTestId('launcher-preview-wrapper');
    expect(launcher.querySelector('svg')).toHaveClass('lucide-message-square');
  });

  it('keeps a custom Feedback icon until the launcher is reset', async () => {
    const { render, other } = fixture();
    other.config.feedback.launcher.buttonIcon = 'alert-circle';
    const user = render(profilesPath + '/other/launcher');
    const icon = await screen.findByRole('combobox', { name: 'Button Icon' });
    expect(icon).toHaveTextContent('Alert');
    await user.click(screen.getByRole('button', { name: 'Reset to Default' }));
    expect(icon).toHaveTextContent('Message');
  });

  it('distinguishes all three purpose combinations even with identical launchers', async () => {
    const { render, profiles, other } = fixture();
    other.config.feedback.launcher.buttonIcon = 'bug';
    profiles.push({
      ...other,
      id: 'issues',
      name: 'Issues',
      config: defaultWidgetProfileConfig(['reports']),
    });
    render(profilesPath);
    const reports = within(await screen.findByRole('group', { name: 'Issues preview' }));
    const feedback = within(screen.getByRole('group', { name: 'Product preview' }));
    const both = within(screen.getByRole('group', { name: 'Support preview' }));
    expect(reports.getByText('Reports')).toBeVisible();
    expect(reports.queryByText('Feedback & Ratings')).toBeNull();
    expect(feedback.getByText('Feedback & Ratings')).toBeVisible();
    expect(feedback.queryByText('Reports')).toBeNull();
    expect(both.getByText('Reports')).toBeVisible();
    expect(both.getByText('Feedback & Ratings')).toBeVisible();
    expect(both.getByTestId('launcher-preview-wrapper')).toBeVisible();
  });
  it('keeps both purposes visible when one separate launcher is hidden', async () => {
    const { render, main } = fixture();
    main.config.launcherMode = 'separate';
    main.config.feedback.launcher.visible = false;
    main.config.reports.launcher.buttonText = { en: 'Contact us' };
    render(profilesPath);
    const both = within(await screen.findByRole('group', { name: 'Support preview' }));
    expect(both.getByText('Reports')).toBeVisible();
    expect(both.getByText('Feedback & Ratings')).toBeVisible();
    expect(both.getByText('Launcher hidden')).toBeVisible();
    expect(both.getByTestId('launcher-preview-wrapper')).toHaveTextContent('Contact us');
  });
  it('shows project links and assignment types only in the usage popover', async () => {
    const { render } = fixture();
    const user = render(profilesPath);
    const count = await screen.findByRole('button', { name: 'Used by 2 projects' });
    expect(screen.getByText('Used by 0 projects')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Used by 0 projects' })).toBeNull();
    expect(screen.queryByText('Inherited')).toBeNull();
    expect(screen.queryByText('Pinned')).toBeNull();
    await user.hover(count);
    const list = await screen.findByRole('dialog', { name: 'Used by 2 projects' });
    await user.hover(list);
    expect(within(list).getByRole('link', { name: 'Shop Inherited' })).toHaveAttribute(
      'href',
      '/projects/p1?tab=widget'
    );
    expect(within(list).getByRole('link', { name: 'Store Pinned' })).toHaveAttribute(
      'href',
      '/projects/p2?tab=widget'
    );
    await user.unhover(list);
    await waitFor(() => expect(list).not.toBeInTheDocument());
    expect(count).not.toHaveFocus();
  });

  it('opens the project list from the keyboard and returns focus on Escape', async () => {
    const { render, projects } = fixture();
    projects[1].widgetProfileId = 'other';
    const user = render(profilesPath);
    const counts = await screen.findAllByRole('button', { name: 'Used by 1 project' });
    counts[0].focus();
    await user.keyboard('{Enter}');
    const list = await screen.findByRole('dialog', { name: 'Used by 1 project' });
    expect(within(list).getByRole('link', { name: 'Shop Inherited' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(counts[0]).toHaveFocus());
  });

  it('shows pins and inheritors and pins the current default by name', async () => {
    const { render, assignments } = fixture();
    const user = render(profilesPath);
    expect(await screen.findByText('Used by 2 projects')).toBeVisible();
    const picker = screen.getByRole('combobox', { name: 'Widget profile for Shop' });
    expect(picker).toHaveTextContent('Global default (Support)');
    await user.click(picker);
    await user.click(screen.getByRole('option', { name: 'Support' }));
    await waitFor(() => expect(assignments).toEqual([{ profileId: 'main' }]));
    await waitFor(() => expect(picker).not.toHaveTextContent('Global default'));
    await user.click(picker);
    await user.click(screen.getByRole('option', { name: 'Global default (Support)' }));
    await waitFor(() => expect(assignments[1]).toEqual({ profileId: null }));
  });
  it('keeps the entire draft across tabs, purposes and disabled configurations', async () => {
    const { render, writes } = fixture();
    const user = render();
    expect(await screen.findByText('Unavailable in Store')).toBeVisible();
    await user.type(await nameInput(user), ' team');
    await user.click(screen.getByRole('tab', { name: 'Capture' }));
    expect(await screen.findByRole('switch', { name: 'User activity trail' })).toBeDisabled();
    await user.click(screen.getByRole('tab', { name: 'Feedback & Ratings' }));
    expect(screen.queryByRole('switch', { name: 'User activity trail' })).toBeNull();
    await user.click(screen.getByRole('switch', { name: 'Enable Screen Recording' }));
    await user.click(screen.getByRole('switch', { name: 'Allow Microphone Recording' }));
    await user.click(screen.getByRole('switch', { name: 'Live annotation' }));
    await user.click(screen.getByRole('tab', { name: 'Forms' }));
    await user.click(screen.getByRole('switch', { name: 'Enable Feedback & Ratings' }));
    expect(screen.queryByRole('tab', { name: 'Invitations' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      name: 'Support team',
      expectedUpdatedAt: '2026-01-02',
      config: {
        feedback: {
          enabled: false,
          capture: {
            enableScreenRecording: true,
            allowRecordingMicrophone: true,
            enableLiveAnnotation: false,
          },
        },
        reports: {
          forms: { categoryIds: ['bug-report', 'shop'], defaultCategoryId: 'shop' },
          capture: { enableScreenRecording: false },
        },
      },
    });
  });
  it('starts separate launchers with a Feedback tab, previews mobile and saves the chosen positions', async () => {
    const { render, writes } = fixture();
    const user = render(profilesPath + '/main/launcher');
    const separate = () => screen.getByRole('button', { name: '+ Separate launcher for Feedback' });
    await user.click(
      await screen.findByRole('button', { name: '+ Separate launcher for Feedback' })
    );
    expect(screen.getByRole('button', { name: 'Feedback' })).toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Mobile' }));
    expect(screen.getAllByTestId('launcher-preview-wrapper')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Report a bug or give feedback' }));
    expect(screen.getByRole('menuitem', { name: 'Bug Report' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Product Rating' })).toBeVisible();
    await user.click(screen.getByRole('switch', { name: 'Use one launcher on mobile' }));
    expect(screen.queryByRole('tab', { name: 'Mobile' })).toBeNull();
    expect(screen.getAllByTestId('launcher-preview-wrapper')).toHaveLength(2);
    const feedback = () => screen.getByRole('button', { name: /^Feedback (tab|button)/ });
    await user.click(feedback());
    const select = async (name: string, option: string) => {
      await user.click(screen.getByRole('combobox', { name }));
      await user.click(screen.getByRole('option', { name: option }));
    };
    await select('Page edge', 'Left');
    await select('Vertical position', 'Upper');
    await select('Launcher style', 'Floating button');
    await user.click(screen.getByRole('button', { name: 'Merge into one launcher' }));
    await user.click(separate());
    await user.click(feedback());
    expect(screen.getByRole('combobox', { name: 'Launcher style' })).toHaveTextContent(
      'Floating button'
    );
    await select('Launcher style', 'Edge tab');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].config).toMatchObject({
      launcherMode: 'separate',
      combineOnMobile: false,
      feedback: { launcher: { launcherStyle: 'edge', edgeSide: 'left', edgePosition: 'upper' } },
    });
  });
  it('stacks overlapping buttons on the same preview and releases the gap when one is hidden', async () => {
    const { render, main } = fixture();
    main.config.feedback.launcher.launcherStyle = 'floating';
    const user = render(profilesPath + '/main/launcher');
    const shared = await screen.findByTestId('launcher-preview-wrapper');
    const canvas = shared.parentElement!.parentElement!;
    expect(canvas).toHaveAttribute('data-testid', 'preview-page');
    const measure = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('inset-0')) return new DOMRect(0, 0, 300, 416);
        return this.dataset.testid === 'launcher-preview-wrapper'
          ? new DOMRect(200, 320, 48, 48)
          : measure.call(this);
      });
    try {
      await user.click(screen.getByRole('button', { name: '+ Separate launcher for Feedback' }));
      const [reports, feedback] = screen.getAllByTestId('launcher-preview-wrapper');
      for (const anchor of [reports, feedback]) {
        expect(anchor.parentElement).toHaveClass('absolute', 'inset-0');
        expect(anchor.parentElement!.parentElement).toBe(feedback.parentElement!.parentElement);
      }
      expect(feedback.parentElement!.parentElement).toHaveAttribute('data-testid', 'preview-page');
      expect(feedback).toHaveStyle({ marginBottom: '56px' });
      await user.click(screen.getByRole('switch', { name: 'Show Reports button' }));
      expect(screen.getByTestId('launcher-preview-wrapper').style.marginBottom).toBe('');
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps visible overlays above the other launcher independently of focus', async () => {
    const { main, render } = fixture();
    main.config.launcherMode = 'separate';
    main.config.reports.launcher.showCaptureItems = true;
    const user = render(profilesPath + '/main/launcher');
    const [reports, feedback] = await screen.findAllByTestId('launcher-preview-wrapper');
    const trigger = within(reports).getByRole('button');
    within(feedback).getByRole('button').focus();
    await user.hover(trigger);
    expect(await screen.findByTestId('launcher-preview-tooltip')).toBeVisible();
    expect(reports.parentElement).toHaveClass('z-5');
    expect(feedback.parentElement).not.toHaveClass('focus-within:z-10');
    await user.click(trigger);
    await user.click(screen.getByRole('menu'));
    expect(reports.parentElement).toHaveClass('z-10');
    await user.click(trigger);
    await user.unhover(trigger);
    expect(reports.parentElement).not.toHaveClass('z-10');
  });

  it('previews a flat menu, inline rating and separate launcher visibility', async () => {
    const { main, render } = fixture();
    main.config.combinedLauncher.showCaptureItems = true;
    main.config.feedback.capture.enableScreenRecording = true;
    const user = render(profilesPath + '/main/launcher');
    await user.click(await screen.findByRole('button', { name: 'Report a bug or give feedback' }));
    expect(screen.getByRole('menuitem', { name: 'Recording' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Bug Report' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'General Feedback' })).toBeVisible();
    await user.click(screen.getByRole('menuitem', { name: 'Product Rating' }));
    const rating = within(screen.getByRole('region', { name: 'Product Rating' }));
    expect(rating.getAllByRole('radio')).toHaveLength(5);
    expect(screen.getByRole('tab', { name: 'On the page' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await user.click(rating.getAllByRole('radio')[3]);
    expect(rating.getByRole('button', { name: /submit rating/i })).toBeVisible();
    await user.click(screen.getByRole('button', { name: '+ Separate launcher for Feedback' }));
    const list = within(screen.getByRole('group', { name: 'Launchers' }));
    expect(list.getByRole('button', { name: /^Reports button/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.click(list.getByRole('switch', { name: 'Show Reports button' }));
    expect(list.getByRole('button', { name: /^Reports button/ })).toHaveTextContent(
      'Hidden · opens from your site'
    );
    await user.click(list.getByRole('button', { name: /^Feedback tab/ }));
    expect(list.getByRole('button', { name: /^Feedback tab/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.click(list.getByRole('switch', { name: 'Show Feedback tab' }));
    expect(screen.getByText(/Launchers hidden/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Merge into one launcher' }));
    expect(screen.queryByRole('button', { name: /^Feedback tab/ })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Show Shared launcher' })).toBeChecked();
  });

  it('opens forms on the page as a dialog or as a drawer that replaces its menu', async () => {
    const { render } = fixture();
    const user = render(profilesPath + '/main/launcher');
    await user.click(await screen.findByRole('button', { name: 'Report a bug or give feedback' }));
    const page = screen.getByRole('tab', { name: 'On the page' });
    await user.click(screen.getByRole('menuitem', { name: 'General Feedback' }));
    const dialog = screen.getByLabelText('Dialog preview');
    expect(dialog).toHaveClass('rounded');
    expect(page).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: 'Report a bug or give feedback' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Dialog preview')).toBeNull();

    await user.click(screen.getByRole('combobox', { name: 'Form shows as' }));
    await user.click(screen.getByRole('option', { name: 'Drawer' }));
    await user.click(screen.getByRole('button', { name: 'Report a bug or give feedback' }));
    const drawer = screen.getByRole('dialog', { name: 'How can we help?' });
    await user.click(within(drawer).getByRole('menuitem', { name: /^Bug Report/ }));
    expect(screen.getByLabelText('Dialog preview')).toHaveClass('border-l');
    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('Dialog preview')).toBeNull();
  });

  it('saves menu overrides separately from the launcher and asks where shared captures go', async () => {
    const { main, render, writes } = fixture();
    const user = render(profilesPath + '/main/launcher');
    await user.click(await screen.findByRole('tab', { name: 'Menu' }));
    await user.click(screen.getByRole('switch', { name: 'Show in menu' }));
    await user.click(screen.getByRole('switch', { name: 'Show live annotation' }));
    await user.click(screen.getByRole('switch', { name: 'Use launcher colors' }));
    await user.click(screen.getByRole('combobox', { name: 'Product Rating menu icon' }));
    await user.click(screen.getByRole('option', { name: /heart/i }));
    await user.click(screen.getByRole('button', { name: 'Report a bug or give feedback' }));
    expect(screen.queryByRole('menuitem', { name: 'Live annotation' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Screenshot' }));
    const choice = within(screen.getByRole('dialog', { name: 'Screenshot' }));
    expect(choice.getByRole('button', { name: 'Reports' })).toBeVisible();
    await user.click(choice.getByRole('button', { name: 'Feedback & Ratings' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].config.combinedLauncher).toMatchObject({
      showCaptureItems: true,
      menuIcons: { rating: 'heart' },
      hiddenCaptureItems: ['live'],
      menuColors: { lightButtonColor: main.config.combinedLauncher.lightButtonColor },
    });
    expect(writes[0].config.feedback.launcher.menuIcons).toBeUndefined();
  });

  it('guards assignment, preserves the current choice on incompatibility and names the project', async () => {
    const { render, assignments } = fixture();
    server.use(
      http.put('/api/v2/projects/p1/widget-profile', () =>
        HttpResponse.json(
          {
            message: 'Incompatible',
            issues: [
              {
                kind: 'unavailable',
                projectId: 'p1',
                projectName: 'Shop',
                purpose: 'feedback',
                unavailableCategoryIds: ['rating'],
              },
            ],
          },
          { status: 409 }
        )
      )
    );
    const user = render('/projects/p1?tab=widget');
    await user.type(await nameInput(user), ' draft');
    const select = screen.getByRole('combobox', { name: 'Widget profile for Shop' });
    await user.click(select);
    await user.click(screen.getByRole('option', { name: 'Product' }));
    expect(screen.getByRole('alertdialog')).toBeVisible();
    expect(assignments).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    const alert = await screen.findByRole('alert');
    await waitFor(() =>
      expect(alert).toHaveTextContent(/Shop.*Feedback & Ratings.*Product Rating/)
    );
    expect(alert).not.toHaveTextContent('Incompatible');
    expect(select).toHaveTextContent('Global default (Support)');
  });
  it('creates and assigns a shared copy atomically with the chosen purposes', async () => {
    const { render, creates, assignments } = fixture();
    const user = render('/projects/p1?tab=widget');
    await user.click(await screen.findByRole('combobox', { name: 'Widget profile for Shop' }));
    await user.click(screen.getByRole('option', { name: 'New profile…' }));
    const modal = within(screen.getByRole('dialog'));
    await user.type(modal.getByLabelText('Profile name'), 'New');
    await user.click(modal.getByRole('combobox'));
    await user.click(screen.getByRole('option', { name: 'Copy of Product' }));
    await user.click(modal.getByRole('button', { name: 'Create and assign' }));
    await waitFor(() =>
      expect(creates).toEqual([
        {
          name: 'New',
          sourceProfileId: 'other',
          assignToProjectId: 'p1',
          enabledPurposes: ['feedback'],
        },
      ])
    );
    expect(assignments).toHaveLength(0);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('heading', { name: 'New' })).toBeVisible();
  });
  it('retains the original revision on refetch and offers an explicit reload after a stale write', async () => {
    const { render, main } = fixture();
    const user = render();
    server.use(
      http.put('/api/v2/widget-profiles/main', () => {
        main.name = 'Latest';
        return HttpResponse.json(
          { error: 'WIDGET_PROFILE_STALE', message: 'Stale profile' },
          { status: 409 }
        );
      })
    );
    await user.type(await nameInput(user), ' draft');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Stale profile');
    expect(screen.getByRole('heading', { name: 'Support draft' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Reload latest/ }));
    expect(await screen.findByRole('heading', { name: 'Latest' })).toBeVisible();
  });
  it('adds forms from the picker and keeps the first menu form as the default', async () => {
    const { render, writes } = fixture();
    const user = render();
    const [reportsAdd] = await screen.findAllByRole('button', { name: 'Add form' });
    await user.click(reportsAdd);
    expect(screen.getByRole('menuitem', { name: /Create or edit forms/ })).toBeVisible();
    await user.click(screen.getByRole('menuitem', { name: /^Feature Request/ }));
    expect(screen.getByRole('button', { name: 'Remove Feature Request' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Make .* default/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Remove Bug Report' }));
    await user.click(screen.getByRole('button', { name: 'Remove Shop issue' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(writes[0]?.config.reports.forms).toEqual({
        categoryIds: ['feature-request'],
        defaultCategoryId: 'feature-request',
      })
    );
  });

  it('blocks incomplete selections and includes inheritors and the global catalog', async () => {
    const { render, writes } = fixture();
    const user = render();
    await user.click(await screen.findByRole('button', { name: 'Remove Bug Report' }));
    const issues = screen.getByRole('alert');
    expect(issues).toHaveTextContent('Global catalog');
    expect(issues).toHaveTextContent('Store');
    expect(issues).not.toHaveTextContent('Shop · Reports');
    expect(issues).toHaveTextContent('Unavailable forms include Shop issue.');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(writes).toHaveLength(0);
  });
  it.each([
    ['launcher-button', 'launcher'],
    ['dialog', 'dialog'],
    ['feedback-ratings', 'invitations'],
    ['prompts', 'invitations'],
    ['capture', 'capture'],
    ['language', 'language'],
  ])('opens the current default for %s', async (path, tab) => {
    const { render, main } = fixture();
    render('/settings/widget-defaults/' + path);
    expect(await screen.findByRole('heading', { name: main.name })).toBeVisible();
    expect(screen.getByLabelText('Path')).toHaveTextContent(profilesPath + '/main/' + tab);
  });
});

it('shows only inheritors before changing the default and keeps pins on the old profile', async () => {
  const { render, main, other } = fixture();
  const requests: unknown[] = [];
  server.use(
    http.put('/api/v2/widget-profiles/default', async ({ request }) => {
      requests.push(await request.json());
      main.isDefault = false;
      other.isDefault = true;
      return HttpResponse.json({ profile: other });
    })
  );
  const user = render(profilesPath);
  await user.click(await screen.findByRole('button', { name: 'Use as default' }));
  const modal = screen.getByRole('dialog');
  expect(modal).toHaveTextContent('Shop');
  expect(modal).not.toHaveTextContent('Store');
  await user.click(within(modal).getByRole('button', { name: 'Use as default' }));
  await waitFor(() => expect(requests).toEqual([{ profileId: 'other' }]));
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Widget profile for Shop' })).toHaveTextContent(
      'Global default (Product)'
    )
  );
  expect(screen.getByRole('combobox', { name: 'Widget profile for Store' })).toHaveTextContent(
    /^Support$/
  );
});

it('offers a replacement even when only deleted projects still pin a profile', async () => {
  const { render, deletedPinNames } = fixture();
  deletedPinNames.push('Retired');
  const requests: unknown[] = [];
  server.use(
    http.delete('/api/v2/widget-profiles/other', async ({ request }) => {
      requests.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    })
  );
  const user = render(profilesPath);
  await user.click(await screen.findByRole('button', { name: 'Delete' }));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('Retired (deleted)');
  expect(within(dialog).getByRole('combobox')).toBeVisible();
  await user.click(within(dialog).getByRole('button', { name: 'Delete profile' }));
  await waitFor(() => expect(requests).toEqual([{ reassignTo: null }]));
});

it.each([null, 'main'])(
  'reassigns all pins on delete with an explicit target %s',
  async (target) => {
    const { projects, render } = fixture();
    projects[1].widgetProfileId = 'other';
    const requests: unknown[] = [];
    server.use(
      http.delete('/api/v2/widget-profiles/other', async ({ request }) => {
        requests.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      })
    );
    const user = render(profilesPath);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    const modal = screen.getByRole('dialog');
    expect(modal).toHaveTextContent('Store');
    if (target) {
      await user.click(within(modal).getByRole('combobox'));
      await user.click(screen.getByRole('option', { name: 'Support' }));
    }
    await user.click(within(modal).getByRole('button', { name: 'Delete profile' }));
    await waitFor(() => expect(requests).toEqual([{ reassignTo: target }]));
  }
);

it('duplicates the saved profile independently', async () => {
  const { render, main, other } = fixture();
  const requests: unknown[] = [];
  server.use(
    http.post('/api/v2/widget-profiles/main/duplicate', async ({ request }) => {
      requests.push(await request.json());
      other.name = 'Support copy';
      return HttpResponse.json({ profile: other });
    })
  );
  const user = render();
  await user.click(await screen.findByRole('button', { name: 'Profile actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Duplicate' }));
  await waitFor(() => expect(requests).toEqual([{ name: 'Support copy' }]));
  expect(await screen.findByRole('heading', { name: 'Support copy' })).toBeVisible();
  expect(main.name).toBe('Support');
});

it('resolves the project default form and shares one save across dialog, invitations and language', async () => {
  const { render, writes } = fixture();
  const user = render('/projects/p1?tab=widget&profileTab=dialog');
  const preview = await screen.findByLabelText('Dialog preview');
  expect(preview).toHaveTextContent('Shop issue');
  await user.click(screen.getByRole('switch', { name: 'Use custom Dialog Title' }));
  const title = screen.getByLabelText('Dialog Title');
  await user.clear(title);
  await user.type(title, 'Report issue');
  expect(preview).toHaveTextContent('Shop issue');
  expect(preview).not.toHaveTextContent('Report issue');
  await user.click(within(preview).getByText('Change category'));
  await user.click(within(preview).getByRole('button', { name: /Bug Report/ }));
  expect(preview).toHaveTextContent('Report issue');
  const settings = within(screen.getByRole('tablist', { name: 'Profile settings' }));
  await user.click(settings.getByRole('tab', { name: 'Invitations' }));
  await user.click(screen.getByRole('switch', { name: 'Ask for a rating automatically' }));
  await user.click(settings.getByRole('tab', { name: 'Language' }));
  await user.click(screen.getByRole('radio', { name: 'Manual (locked)' }));
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].config).toMatchObject({
    reports: { dialogContent: { title: { en: 'Report issue' } } },
    feedback: {
      dialogContent: { title: null },
      invitations: { invitations: [{ enabled: true, mode: 'automatic' }] },
    },
    language: { mode: 'manual', defaultLanguage: 'en' },
  });
});

it('preserves explicit absence, empty selectors and a disabled tooltip on an unrelated edit', async () => {
  const { render, main, writes } = fixture();
  main.config.reports.dialogContent.absentTexts = ['title'];
  expect(resolveDialogContentPreview(main.config.reports.dialogContent, 'en').title).toBe(
    'Report a Bug'
  );
  main.config.reports.capture.liveAnnotationSelectorAttributes = [];
  main.config.combinedLauncher.tooltipEnabled = false;
  main.config.combinedLauncher.tooltipText = { en: 'Help', de: 'Hilfe' };
  const user = render(profilesPath + '/main/launcher');
  expect(await screen.findByRole('switch', { name: 'Show Tooltip' })).not.toBeChecked();
  await user.type(await nameInput(user), ' 2');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].config).toMatchObject({
    reports: {
      dialogContent: { absentTexts: ['title'] },
      capture: { liveAnnotationSelectorAttributes: [] },
    },
    combinedLauncher: { tooltipEnabled: false, tooltipText: { en: 'Help', de: 'Hilfe' } },
  });
});

it('resets just one color mode and guards navigation away from the editor', async () => {
  const { main, render, writes } = fixture();
  main.config.reports.dialogColors.lightBackgroundColor = '#fdfdfd';
  main.config.reports.dialogColors.darkBackgroundColor = '#121212';
  const user = render(profilesPath + '/main/dialog');
  await user.click(await screen.findByRole('tab', { name: 'Colors' }));
  const background = () =>
    screen.getByLabelText('Dialog preview').style.getPropertyValue('--wp-background');
  await user.click(screen.getByRole('tab', { name: 'Dark' }));
  expect(background()).toBe('#121212');
  await user.click(screen.getByRole('button', { name: 'Reset to Dark Default' }));
  expect(background()).toBe('#0a0a0a');
  await user.click(screen.getByRole('tab', { name: 'Light' }));
  expect(background()).toBe('#fdfdfd');
  await user.click(screen.getByRole('link', { name: 'All profiles' }));
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Save changes' })
  );
  expect(await screen.findByRole('button', { name: 'New profile' })).toBeVisible();
  expect(writes[0].config.reports.dialogColors).toMatchObject({
    lightBackgroundColor: '#fdfdfd',
    darkBackgroundColor: '#0a0a0a',
  });
  expect(writes[0].config.feedback.dialogColors.lightBackgroundColor).toBe('#ffffff');
});

it('creates a recommended profile only after selecting at least one purpose', async () => {
  const { render, creates } = fixture();
  const user = render(profilesPath);
  await user.click(await screen.findByRole('button', { name: 'New profile' }));
  const modal = within(screen.getByRole('dialog'));
  await user.type(modal.getByLabelText('Profile name'), 'Ideas');
  await user.click(modal.getByRole('checkbox', { name: 'Reports' }));
  expect(modal.getByRole('button', { name: 'Create profile' })).toBeDisabled();
  await user.click(modal.getByRole('checkbox', { name: 'Feedback & Ratings' }));
  await user.click(modal.getByRole('button', { name: 'Create profile' }));
  await waitFor(() => expect(creates).toEqual([{ name: 'Ideas', enabledPurposes: ['feedback'] }]));
  await waitFor(() =>
    expect(screen.getByLabelText('Path')).toHaveTextContent(profilesPath + '/created')
  );
});

it('keeps ordinary conflicts editable and clears the error on the next change', async () => {
  const { render, writes } = fixture();
  server.use(
    http.put(
      '/api/v2/widget-profiles/main',
      () =>
        HttpResponse.json({ error: 'CONFLICT', message: 'Name already taken' }, { status: 409 }),
      { once: true }
    )
  );
  const user = render();
  expect(await screen.findByRole('link', { name: 'All profiles' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Widget profile' })).toBeNull();
  const name = await nameInput(user);
  await user.clear(name);
  await user.type(name, 'Product{Enter}');
  expect(screen.getByRole('heading', { name: 'Product' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByText('Name already taken')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Reload latest/ })).toBeNull();
  await user.type(await nameInput(user), ' team');
  await waitFor(() => expect(screen.queryByText('Name already taken')).toBeNull());
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(writes[0]?.name).toBe('Product team'));
});

it.each([
  [profilesPath + '/main/invitations', profilesPath + '/main/forms'],
  ['/projects/p1?tab=widget&profileTab=invitations', '/projects/p1?tab=widget&profileTab=forms'],
])('stays on Forms after enabling Feedback from %s', async (entry, expected) => {
  const { main, render } = fixture();
  main.config.feedback.enabled = false;
  const user = render(entry);
  await waitFor(() => expect(screen.getByLabelText('Path')).toHaveTextContent(expected));
  await user.click(await screen.findByRole('switch', { name: 'Enable Feedback & Ratings' }));
  expect(screen.getByRole('tab', { name: 'Forms' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: 'Invitations' })).toHaveAttribute(
    'aria-selected',
    'false'
  );
});

it('guards leaving the project widget and creating or duplicating while editing', async () => {
  const { render, writes, creates } = fixture();
  const user = render('/projects/p1?tab=widget');
  await user.type(await nameInput(user), ' draft');
  const cancel = async () => {
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' })
    );
    expect(screen.getByRole('heading', { name: 'Support draft' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  };
  await user.click(screen.getByRole('link', { name: 'Project reports' }));
  await cancel();
  await user.click(screen.getByRole('button', { name: 'Profile actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
  await cancel();
  await user.click(screen.getByRole('combobox', { name: 'Widget profile for Shop' }));
  await user.click(screen.getByRole('option', { name: 'New profile…' }));
  await cancel();
  expect(writes).toHaveLength(0);
  expect(creates).toHaveLength(0);
});

it('lets admins edit a project-only invitation while previewing the global catalog', async () => {
  const { render, main, shop, writes } = fixture();
  const form = shop.categories.find((category) => category.preset === 'feedback')!;
  shop.categories.push({ ...form, id: 'checkout', label: 'Shop checkout', portalVisible: false });
  main.config.feedback.forms.categoryIds = ['feedback', 'checkout'];
  main.config.feedback.invitations.invitations.push({
    id: 'experience',
    name: 'Experience',
    enabled: false,
    mode: 'developer',
    categoryId: 'checkout',
    question: { en: 'How was checkout?' },
    maybeLater: true,
    neverAsk: true,
  });
  const user = render(profilesPath + '/main/invitations');
  const toggle = await screen.findByRole('switch', { name: 'Enable Experience' });
  await user.click(screen.getByRole('button', { name: 'Preview now' }));
  expect(
    screen.getByText('The invitation form is unavailable in this preview catalog.')
  ).toBeVisible();
  await user.click(toggle);
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  expect(screen.getByRole('combobox', { name: 'Feedback form' })).toHaveTextContent(
    'Shop checkout'
  );
  await user.click(screen.getByRole('button', { name: 'Apply' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].config.feedback.invitations.invitations).toMatchObject([
    { id: 'experience', enabled: true, categoryId: 'checkout' },
  ]);
});

it('shows the stored default language and retains it on a mode change', async () => {
  const { render, main, writes } = fixture();
  main.config.language = { mode: 'manual', defaultLanguage: 'de' };
  const user = render(profilesPath + '/main/language');
  const trigger = await screen.findByRole('combobox', { name: /default language/i });
  await waitFor(() => expect(trigger).toHaveTextContent('Deutsch'));
  expect(trigger).not.toHaveAttribute('data-placeholder');
  await user.click(screen.getByRole('radio', { name: 'Auto-detect' }));
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(writes[0]?.config.language).toEqual({ mode: 'auto', defaultLanguage: 'de' })
  );
});

it('rejects invalid, duplicate and excess live annotation attributes', async () => {
  const { render, main, writes } = fixture();
  const attributes = Array.from({ length: 9 }, (_, i) => 'data-a' + i);
  main.config.reports.capture.liveAnnotationSelectorAttributes = attributes;
  const user = render(profilesPath + '/main/capture');
  const input = await screen.findByRole('textbox', { name: 'Preferred selector attributes' });
  await user.type(input, 'aria-label{Enter}');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveAccessibleDescription(/Enter a data-\* attribute name/);
  await user.clear(input);
  await user.type(input, 'data-a1{Enter}');
  expect(input).toHaveAccessibleDescription('data-a1 is already in the list.');
  await user.clear(input);
  await user.type(input, 'data-tenth');
  await user.click(screen.getByRole('button', { name: 'Add' }));
  await user.type(input, 'data-eleventh{Enter}');
  expect(input).toHaveAccessibleDescription('You can add up to 10 attributes.');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(writes[0]?.config.reports.capture.liveAnnotationSelectorAttributes).toEqual([
      ...attributes,
      'data-tenth',
    ])
  );
});

it('previews forms in a drawer when the launcher shows forms as a drawer', async () => {
  const { render, main } = fixture();
  main.config.reports.launcher.formDisplay = 'drawer';
  main.config.feedback.launcher.formDisplay = 'drawer';
  main.config.combinedLauncher.formDisplay = 'drawer';
  const user = render(profilesPath + '/main/dialog');
  const preview = await screen.findByRole('tablist', { name: 'Preview' });
  await user.click(within(preview).getByRole('tab', { name: 'Drawer' }));
  expect(screen.getByLabelText('Dialog preview')).toHaveClass('border-l');
});

it('uses form defaults until Feedback text is explicitly supplied and shares overrides with Rating', async () => {
  const { render, writes, main } = fixture();
  main.config.feedback.dialogContent.absentTexts = ['title', 'submitButtonText'];
  const user = render(profilesPath + '/main/dialog');
  const panel = await screen.findByRole('tabpanel', { name: 'Dialog' });
  await user.click(within(panel).getByRole('tab', { name: 'Feedback & Ratings' }));
  const feedback = screen.getByLabelText('Dialog preview');
  expect(feedback).toHaveTextContent('General Feedback');
  expect(feedback).toHaveTextContent('Send feedback');
  expect(screen.queryByRole('switch', { name: 'Show Priority' })).toBeNull();
  expect(screen.queryByDisplayValue('Report a Bug')).toBeNull();
  expect(screen.queryByDisplayValue('Submit Report')).toBeNull();
  await user.click(screen.getByRole('switch', { name: 'Use custom Dialog Title' }));
  expect(screen.getByLabelText('Dialog Title')).toHaveValue('');
  expect(feedback).toHaveTextContent('General Feedback');
  await user.type(screen.getByLabelText('Dialog Title'), 'Your experience');
  expect(feedback).toHaveTextContent('Your experience');
  await user.click(within(feedback).getByText('Change category'));
  await user.click(within(feedback).getByRole('button', { name: /Product Rating/ }));
  expect(feedback).toHaveTextContent('Your experience');
  expect(feedback).toHaveTextContent('Submit rating');
  await user.click(screen.getByRole('switch', { name: 'Use custom Submit Button Text' }));
  await user.type(screen.getByLabelText('Submit Button Text'), 'Send now');
  expect(feedback).toHaveTextContent('Send now');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(writes[0]?.config.feedback.dialogContent).toMatchObject({
      title: { en: 'Your experience' },
      submitButtonText: { en: 'Send now' },
      descriptionPlaceholder: null,
    })
  );
});

it('limits Reports overrides to the Bug Report preset and its title to the original form', async () => {
  const { main, render, shop } = fixture();
  shop.categories.push({ ...shop.categories[0], id: 'copy', label: 'Copy' });
  main.config.reports.forms.categoryIds = ['bug-report', 'copy', 'feature-request'];
  main.config.reports.forms.defaultCategoryId = 'copy';
  main.config.reports.dialogContent = {
    title: { en: 'New issue' },
    titlePlaceholder: { en: 'Brief summary' },
    descriptionPlaceholder: { en: 'More details' },
    submitButtonText: { en: 'Submit issue' },
    showPriority: true,
  };
  const user = render('/projects/p1?tab=widget&profileTab=dialog');
  const preview = await screen.findByLabelText('Dialog preview');
  expect(preview).toHaveTextContent('Copy');
  expect(preview).toHaveTextContent('Submit issue');
  expect(within(preview).getByPlaceholderText('Brief summary')).toBeVisible();
  expect(within(preview).getByPlaceholderText('More details')).toBeVisible();
  await user.click(within(preview).getByText('Change category'));
  await user.click(within(preview).getByRole('button', { name: /Feature Request/ }));
  expect(preview).toHaveTextContent('Feature Request');
  expect(preview).toHaveTextContent('Submit request');
  expect(within(preview).getByPlaceholderText('What would you like to see?')).toBeVisible();
  expect(within(preview).getByPlaceholderText('How would it help you?')).toBeVisible();
  await user.click(within(preview).getByText('Change category'));
  await user.click(within(preview).getByRole('button', { name: /Bug Report/ }));
  expect(preview).toHaveTextContent('New issue');
});

it('lets admins clear and replace invitation intervals or save their defaults', async () => {
  const { main, render, writes } = fixture();
  main.config.feedback.invitations.timing.submittedDays = 33;
  const user = render(profilesPath + '/main/invitations');
  await user.click(await screen.findByText('Default invitation timing in days'));
  const repeat = screen.getByLabelText('After closing');
  await user.clear(repeat);
  expect(repeat).toHaveValue(null);
  await user.type(repeat, '7');
  expect(repeat).toHaveValue(7);
  await user.clear(screen.getByLabelText('After submitting'));
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(writes[0]?.config.feedback.invitations.timing).toMatchObject({
      repeatDays: 7,
      submittedDays: 180,
    })
  );
});
