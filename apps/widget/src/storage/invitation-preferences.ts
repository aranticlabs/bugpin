import {
  mergePreferences,
  recordInvitationAction,
  type InvitationAction,
  type InvitationPreferences,
  type PublicInvitationSettings,
} from '@shared/widget-invitations';
import { WIDGET_API_PATH } from '../api/config-url.js';

interface InvitationScope {
  serverUrl: string;
  apiKey: string;
  projectId: string;
  invitationSettings: PublicInvitationSettings;
}

async function visitorKey(scope: string, userId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([scope, userId]))
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function legacyKey(key: string) {
  return key.replace(/^bugpin-invitations-/, 'bugpin-prompts-');
}

function read(key: string, fallback: InvitationPreferences): InvitationPreferences {
  try {
    const raw = localStorage.getItem(key) ?? localStorage.getItem(legacyKey(key));
    if (raw) {
      const value: InvitationPreferences = JSON.parse(raw);
      if (Number.isFinite(value.firstVisit) && Array.isArray(value.pauses)) {
        return mergePreferences(value, fallback, Date.now());
      }
    }
  } catch {
    // Storage may be disabled on the embedding site.
  }
  return fallback;
}

export function invitationVisitor(config: InvitationScope, userId?: string) {
  const scope = config.serverUrl + '/' + config.projectId;
  const anonymous = 'bugpin-invitations-' + scope;
  let preferences = read(anonymous, { firstVisit: Date.now(), pauses: [] });
  let key = anonymous;
  let visitor: string | undefined;
  let ready = false;

  function persist() {
    preferences = read(key, preferences);
    try {
      localStorage.setItem(key, JSON.stringify(preferences));
      localStorage.removeItem(legacyKey(key));
    } catch {
      // Retain the current page's restrictions in memory.
    }
  }

  async function sync() {
    if (!visitor) return;
    try {
      const response = await fetch(config.serverUrl + WIDGET_API_PATH + '/invitation-preferences', {
        method: 'POST',
        credentials: 'omit',
        keepalive: true,
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': config.apiKey },
        body: JSON.stringify({ visitorKey: visitor, preferences }),
      });
      if (!response.ok) return;
      const data = await response.json();
      preferences = mergePreferences(preferences, data.preferences, Date.now());
      persist();
      ready = true;
    } catch {
      // The next connection will merge the original deadlines.
    }
  }

  async function initialize() {
    if (!userId) {
      persist();
      ready = true;
      return;
    }
    if (!globalThis.crypto?.subtle) return;
    try {
      // Claim the anonymous restrictions before another identity can be selected.
      localStorage.removeItem(anonymous);
      localStorage.removeItem(legacyKey(anonymous));
    } catch {
      // No persistent anonymous state is available.
    }
    try {
      visitor = await visitorKey(scope, userId);
      key += '-' + visitor;
      persist();
      await sync();
    } catch {
      // Without a project-scoped key an identified visitor cannot safely receive invitations.
    }
  }

  const initialized = initialize();
  return {
    initialized,
    sync,
    current() {
      if (!ready) return undefined;
      preferences = read(key, preferences);
      return preferences;
    },
    record(action: InvitationAction) {
      const next = recordInvitationAction(
        config.invitationSettings,
        preferences,
        action,
        Date.now()
      );
      if (preferences === next) return;
      preferences = next;
      if (userId && !visitor) return;
      persist();
      void sync();
    },
  };
}
