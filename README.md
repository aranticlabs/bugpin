<div align="center">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="apps/console/public/branding/dark/logo-dark.svg" />
        <img src="apps/console/public/branding/light/logo-light.svg" width="400" alt="BugPin" />
    </picture><br /><br />
    <p><big><strong>The self-hosted, open-source visual bug reporting tool.</strong></big><br />
    Capture screenshots and screen recordings, annotate issues, and track bugs from your web applications.</p>
    <!-- <a target="_blank" href="https://github.com/aranticlabs/bugpin"><img src="https://img.shields.io/github/stars/aranticlabs/bugpin?style=flat" /></a> -->
    <a target="_blank" href="https://github.com/aranticlabs/bugpin"><img src="https://img.shields.io/github/last-commit/aranticlabs/bugpin" /></a>
    <a target="_blank" href="https://github.com/aranticlabs/bugpin/blob/main/LICENSE"><img src="https://img.shields.io/badge/Admin%20Console%20license-AGPL--3.0-blue.svg" alt="Admin Console license: AGPL-3.0" /></a>
    <a target="_blank" href="apps/widget/LICENSE"><img src="https://img.shields.io/badge/Widget%20license-MIT-yellow.svg" alt="Widget license: MIT" /></a>
</div>
<br />

### Admin Console

Manage projects and triage reports. Light and dark mode out of the box.

**Light Mode**

<img src="./apps/console/public/images/bugpin-dashboard.png" width="800" alt="BugPin Admin Console: Light Mode" />

**Dark Mode**

<img src="./apps/console/public/images/bugpin-dashboard-dark.png" width="800" alt="BugPin Admin Console: Dark Mode" />

### Widget

Capture screenshots, record the screen, and annotate issues from any page on your site.

<img src="./apps/console/public/images/bugpin-widget-dialog.png" width="800" alt="BugPin Widget" />

- Embeds with a single script tag. Works with React, Vue, Angular, Svelte, or vanilla JS
- Shadow DOM isolation: widget styles never leak into your site, and your CSS never bleeds into the widget
- Offline-safe: reports are cached locally and synced when the connection returns
- Annotation tools: pen, shapes, arrows, text, privacy blur
- Screen recording with a pen, laser pointer, click effects, and optional microphone audio; recordings survive a crash or reload
- Translated into 9 languages (English, German, French, Dutch, Spanish, Italian, Japanese, Brazilian Portuguese, Simplified Chinese) with automatic detection

# Features

- **Visual Bug Reporting** - Capture screenshots with one click
- **Annotation Tools** - Draw, highlight, and annotate screenshots
- **Screen Recording** - Record the page from the widget or attach a video, with quality, duration, size, and daily upload limits set globally or per project
- **Automated Metadata Collection** - Failed network requests (4xx, 5xx), console errors, and OS/browser/device info captured automatically
- **Offline Support** - Reports are buffered and sent when back online
- **Self-Hosted** - Your data stays on your servers
- **Reporter Portal** - Email sign-in, private feedback history, conversations and progress tracking; see the [setup and deployment guide](https://docs.bugpin.io/configuration/reporter-portal)
- **Multi-Project** - Manage multiple projects with separate API keys
- **Multilingual Widget** - Widget and reporter emails translated into 9 languages, with per-project language settings
- **Export Diagnostics** - Export a report's full context as Markdown, plain text, an AI prompt, or JSON, with section toggles and redactions
- **Enhanced Security Features** - Domain whitelists, configurable rate limiting, HSTS, and secure headers
- **GitHub Integration** - Forward reports to GitHub Issues, with optional public links to attached videos
- **Dark Mode** - Admin Console supports light and dark themes

# Quick Start

Get BugPin up and running in under 5 minutes. This guide will walk you through the basic setup to start capturing and managing bug reports.

## Install

### Docker Compose

Requires Docker Engine 20.10+, Docker Compose 2.17+, an x86-64 (amd64) host, and 512 MB of RAM (1 GB or more for production). See the [full requirements](https://docs.bugpin.io/installation/docker#prerequisites).

Download the repository's [Compose file](deploy/docker-compose.yml), then start it:

```bash
curl -O https://raw.githubusercontent.com/aranticlabs/bugpin/main/deploy/docker-compose.yml
docker compose up -d
```

Open `http://localhost:7300/console/`.

| Service          | Port                                       | Purpose                                              |
| ---------------- | ------------------------------------------ | ---------------------------------------------------- |
| `bugpin-core`    | `4300`, private Compose network only       | API, authentication, SQLite, uploads, email, widget  |
| `bugpin-console` | `7300`                                     | Admin Console and Reporter Portal, with API proxying |
| `bugpin-portal`  | `7310`, optional `separate-portal` profile | Reporter Portal only                                 |

Only the server mounts `./data:/data`. The server writes its proxy token to the shared `bugpin-proxy` volume, which frontends mount read-only. Keep every image on the same release tag. To pin a release or configure a reverse proxy, copy [.env.example](.env.example) to `.env`.

The Reporter Portal is served at `/reporter-portal/` by default. For your own hostname, a separate portal host, HTTPS behind a reverse proxy, or the single-container image, see the [Docker installation](https://docs.bugpin.io/installation/docker), [Reverse Proxy and HTTPS](https://docs.bugpin.io/installation/reverse-proxy), and [Separate Portal Host](https://docs.bugpin.io/installation/separate-portal-host) guides.

For local development, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Login

On first start, BugPin creates an admin account from these environment variables:

| Variable         | Default             |
| ---------------- | ------------------- |
| `ADMIN_EMAIL`    | `admin@example.com` |
| `ADMIN_PASSWORD` | `changeme123`       |

The initial password only works once. After the first login, BugPin asks you to choose a new password before you can use the Admin Console or the API. Instances that still use the initial password after an update ask for the change on the next login.

> [!NOTE]
> The variables are only read when no users exist yet. Changing them later does not change an existing account. Development mode (`bun run dev`) does not require the password change.

## Create a Project

Projects organize bug reports and provide the API key used by the widget.

1. Open the Admin Console and go to **Projects**
2. Click **Create Project** and enter a name
3. Copy the **API Key** shown after creation. You'll need it in the next step.

## Widget Integration

Pick whichever method fits your stack. Replace `YOUR_API_KEY` with the key from the previous step.

### Option 1: Script Tag

Add this before the closing `</body>` tag:

```html
<!-- Start of BugPin Widget -->
<script src="http://localhost:7300/widget.js" data-api-key="YOUR_API_KEY"></script>
<!-- End of BugPin Widget -->
```

No `serverUrl` needed: the widget reads it from the script tag automatically.

### Option 2: npm Package

Install via your bundler (Vite, webpack, etc.):

```bash
npm install @arantic/bugpin-widget
```

Then initialize in your app:

```javascript
import BugPin from '@arantic/bugpin-widget';

await BugPin.init({
  apiKey: 'YOUR_API_KEY',
  serverUrl: 'http://localhost:7300',
});
```

When using the npm package, `serverUrl` is required since the widget no longer loads from a `<script>` tag.

## Full Documentation

Full documentation is available at [docs.bugpin.io](https://docs.bugpin.io):

- [Docker Installation](https://docs.bugpin.io/installation/docker)
- [Bun Installation](https://docs.bugpin.io/installation/bun)
- [Reverse Proxy](https://docs.bugpin.io/installation/reverse-proxy)
- [Configuration](https://docs.bugpin.io/configuration/server)
- [Widget Installation](https://docs.bugpin.io/widget/installation)
- [GitHub Integration](https://docs.bugpin.io/integrations/github)
- [API Reference](https://docs.bugpin.io/api/overview)
- [Security](https://docs.bugpin.io/security/settings)

## Tech Stack

- **Server**: Bun, Hono, SQLite
- **Admin Console**: React, TanStack Query, Tailwind CSS
- **Widget**: Preact, Fabric.js, Shadow DOM

## Support

- [GitHub Issues](https://github.com/aranticlabs/bugpin/issues) - Bug reports and feature requests
- [Documentation](https://docs.bugpin.io) - Guides and reference

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting pull requests.

## License

BugPin uses a multi-license approach:

- **Server & Admin Console**: [AGPL-3.0](LICENSE)
- **Widget**: [MIT](apps/widget/LICENSE)

Enterprise Edition features are proprietary and not open-source software. They are covered by the [BugPin Business License](LICENSE-EE).
