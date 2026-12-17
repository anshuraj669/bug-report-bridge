// Backend for the settings page (Jira admin page). Every call checks the user is a Jira admin:
// resolvers can be invoked from any page that has this function, so the page alone isn't enough.

import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { currentSettings, saveSettings, resetSettings } from '../lib/settings';
import { DEFAULTS } from '../config';
import { DEFAULT_TEMPLATES, TEMPLATE_PLACEHOLDERS, unknownPlaceholders } from '../lib/heuristics';
import { listOrganizations } from '../lib/jira';

const resolver = new Resolver();

async function asUserJson(path) {
  const res = await api.asUser().requestJira(path, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Jira API ${res.status}`);
  return res.json();
}

async function requireAdmin() {
  const body = await asUserJson(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  if (!body?.permissions?.ADMINISTER?.havePermission) throw new Error('Only Jira admins can change Bug Report Bridge settings.');
}

function adminOnly(fn) {
  return async (req) => {
    try {
      await requireAdmin();
      return { ok: true, data: await fn(req) };
    } catch (e) {
      console.error(e);
      return { ok: false, error: e.message || String(e) };
    }
  };
}

async function projects(typeKey) {
  const data = await asUserJson(route`/rest/api/3/project/search?typeKey=${typeKey}&maxResults=100&orderBy=name`);
  return (data?.values || []).map((p) => ({ key: p.key, name: p.name }));
}

resolver.define(
  'getSettings',
  adminOnly(async () => {
    const [settings, software, serviceDesks, organizations] = await Promise.all([
      currentSettings(),
      projects('software'),
      projects('service_desk'),
      listOrganizations('user').catch((e) => {
        console.warn(`Organization list failed: ${e.message}`);
        return [];
      }),
    ]);
    return {
      organizations,
      settings,
      defaults: { ...DEFAULTS, templates: {} },
      defaultTemplates: DEFAULT_TEMPLATES,
      placeholders: TEMPLATE_PLACEHOLDERS,
      projects: { software, serviceDesks },
    };
  })
);

resolver.define(
  'saveSettings',
  adminOnly(async (req) => {
    const input = req.payload?.settings || {};
    // Warn about typos like {nmae}; they'd be sent to customers as typed.
    const typos = Object.entries(input.templates || {})
      .map(([k, t]) => [k, unknownPlaceholders(k, t || '')])
      .filter(([, u]) => u.length)
      .map(([k, u]) => `The "${k}" message uses unknown placeholder(s): ${u.map((x) => `{${x}}`).join(', ')}.`);
    if (typos.length) return { saved: false, problems: typos };
    return saveSettings(input);
  })
);

resolver.define('resetSettings', adminOnly(() => resetSettings()));

export const settingsHandler = resolver.getDefinitions();
