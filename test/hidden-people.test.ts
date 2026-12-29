import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from './signed-worker';
import MANIFEST from '../src/manifest.json';
import { renderView } from '../src/templates/liquid';

/** The CMS sends masks for team members' names and contact details it hides from this plugin or user. */
const views = {
  async fetch(input: RequestInfo | URL): Promise<Response> {
    try {
      return new Response(await readFile(fileURLToPath(new URL(`../views${new URL(String(input)).pathname}`, import.meta.url).href), 'utf8'));
    } catch {
      return new Response('not found', { status: 404 });
    }
  },
} as unknown as Fetcher;

const WEDDING = { id: 1, page_type: 'wedding', name: 'Ada & Grace', slug: 'wedding-1', weight: 5, start: '2027-10-10T00:00', lect: {} };
const member = (name: string, email: string, phone: string, slug = '***') => ({ id: 2, page_type: 'wedding_member', name, slug, weight: 5, start: null, lect: { role: 'planner', email, phone, _pointers: { wedding: '1' } } });
const SHOWN = member('Mary Jackson', 'mary@example.com', '91234567', 'member-1');
const HIDDEN = member('***', '***', '***');
const PARTIAL = member('M*** Ja***n', 'ma***y@ex***e.com', '9***7');

let stored: ReturnType<typeof member>;
let headers: Headers[];
let saved: { name?: string; lect: Record<string, unknown> } | undefined;

beforeEach(() => {
  stored = SHOWN;
  headers = [];
  saved = undefined;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    headers.push(new Headers(init?.headers));
    if (init?.method === 'PUT') saved = JSON.parse(String(init.body));
    if (init?.method === 'DELETE' || (init?.method === 'POST' && url.pathname === '/__cms/pages/delete-children')) return Response.json({ trashed: 0, done: true });
    if (url.pathname === '/__cms/pages/1') return Response.json({ page: WEDDING });
    if (url.pathname === '/__cms/pages/2') return Response.json({ page: stored });
    const pages = url.searchParams.get('page_type') === 'wedding_member' ? [stored] : [];
    return Response.json({ pages, total: pages.length });
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

async function call(path: string, body?: Record<string, string>, reveal = true): Promise<string> {
  const response = await worker.fetch(new Request(`https://wedding.test/__plugin/admin/weddings/1/${path}`, {
    method: body ? 'POST' : 'GET',
    body: body && new URLSearchParams(body),
    headers: { 'x-plugin-secret': 'secret', 'x-cms-user': JSON.stringify({ id: 7, role: 'admin', pii_reveal: reveal, acting_token: 'signed' }) },
  }), { VIEWS: views, CMS_URL: 'https://cms.test', PLUGIN_SECRET: 'secret' });
  const view = response.headers.get('x-cms-view-path');
  return view ? renderView(views, view, await response.json() as Record<string, unknown>) : response.text();
}
const NOTICE = 'Ask an administrator to approve';

it('asks to see real team members', () => {
  expect(MANIFEST.capabilities).toEqual(['reveal:wedding_member']);
});

it('proves who is signed in on every call, and asks for partial names when they may not see them', async () => {
  for (const reveal of [true, false]) {
    headers = [];
    await call('team', undefined, reveal);
    await call('team/2', { name: 'Mary', role: 'planner' }, reveal);
    await call('delete', {}, reveal);
    expect(headers.length).toBeGreaterThan(8);
    for (const sent of headers) {
      expect(sent.get('x-acting-user-id')).toBe('7');
      expect(sent.get('x-acting-user-token')).toBe('signed');
      expect(sent.get('x-mask-style')).toBe(reveal ? null : 'partial');
    }
  }
});

it.each(['team', 'team/2', 'checklist', 'checklist/new'])('says on %s when the approval is missing', async (path) => {
  expect(await call(path)).toContain('Mary Jackson');
  expect(await call(path)).not.toContain(NOTICE);
  stored = HIDDEN;
  expect(await call(path)).toContain(NOTICE);
  // Someone without permission is not helped by an approval; they can still tell people apart.
  stored = PARTIAL;
  const page = await call(path, undefined, false);
  expect(page).toContain('M*** Ja***n');
  expect(page).not.toContain(NOTICE);
});

it('never puts a mask in a field, where the browser would refuse it as an email', async () => {
  const shown = await call('team/2');
  for (const value of ['Mary Jackson', 'mary@example.com', '91234567']) expect(shown).toContain(`value="${value}"`);
  expect(shown).not.toContain('details_hidden');
  for (const page of [HIDDEN, PARTIAL]) {
    stored = page;
    const form = await call('team/2');
    expect(form).toContain('name="details_hidden"');
    expect(form).toContain(`placeholder="${page.lect.email}"`);
    expect(form).not.toMatch(/value="[^"]*\*/);
    expect(form).not.toContain('required');
  }
});

it('keeps hidden details that are left blank and saves the ones entered', async () => {
  stored = HIDDEN;
  await call('team/2', { details_hidden: '1', name: '', email: '', phone: '', role: 'couple', notes: 'Hi' });
  expect(saved).not.toHaveProperty('name');
  for (const key of ['name', 'email', 'phone']) expect(saved!.lect).not.toHaveProperty(key);
  expect(saved!.lect).toMatchObject({ role: 'couple', notes: { en: 'Hi' } });

  await call('team/2', { details_hidden: '1', name: 'Dorothy', email: 'dorothy@example.com', phone: '', role: 'couple' });
  expect(saved).toMatchObject({ name: 'Dorothy', lect: { name: { en: 'Dorothy' }, email: 'dorothy@example.com' } });
  expect(saved!.lect).not.toHaveProperty('phone');

  // Someone who can see the details clears one by blanking it.
  stored = SHOWN;
  await call('team/2', { name: 'Mary Jackson', email: '', phone: '91234567', role: 'planner' });
  expect(saved).toMatchObject({ name: 'Mary Jackson', lect: { email: '', phone: '91234567' } });
});
