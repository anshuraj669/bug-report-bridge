// Backend for the help center panel. The request key comes from Forge's trusted context
// (the request the customer is viewing), never from the frontend.

import Resolver from '@forge/resolver';
import { loadSettings } from '../lib/settings';
import { getPortalStatus } from '../core/bridge';

const resolver = new Resolver();

resolver.define('getPortalStatus', async (req) => {
  try {
    await loadSettings();
    const ext = req.context?.extension || {};
    const key = ext.request?.key || ext.issue?.key;
    if (!key) return { ok: true, data: { enabled: true, escalated: false } };
    return { ok: true, data: await getPortalStatus(key) };
  } catch (e) {
    console.error(`Portal status failed: ${e.message}`);
    return { ok: false, error: 'Status is not available right now.' };
  }
});

export const portalHandler = resolver.getDefinitions();
