import { signedCmsFetch } from '@lionrockjs/worker-cms-plugin';
// ============================================================
// Wedding Planner CMS bridge.
//
// Shared Plugin API client/types and neutral lect readers live in
// @lionrockjs/worker-cms-plugin. Everything the planner stores — weddings,
// checklist tasks, budget items, rundown items — is a CMS page (the plugin has
// no database of its own). This file adds only the planner-specific helpers.
// ============================================================

import {
  CmsClient as BaseCmsClient,
  attr,
  compareByWeightThenName,
  items,
  localized,
  pointer,
  type CmsClientEnv,
  type CmsListPointer,
  type CmsPage,
  type CmsPageInput,
  CmsApiError,
  CmsNotConfiguredError,
} from '@lionrockjs/worker-cms-plugin';
import {
  creditShortfall,
  withCredits,
  type CmsCreditCurrency,
  type CmsCreditMethods,
  type CmsCreditShortfall,
} from '@lionrockjs/worker-cms-plugin-decorator-credits';

/** Manifest id — must equal MANIFEST.id and the CMS-registered plugin id. */
export const PLUGIN_ID = 'wedding-planner';

export const ADMIN_BASE = `/admin/plugins/${PLUGIN_ID}`;

/** Native CMS admin endpoint used by drag-sort tables to persist page weights in one request. */
export const CMS_BATCH_WEIGHT_ACTION = '/admin/pages/batch-weight';

export {
  CmsApiError,
  CmsNotConfiguredError,
  attr,
  compareByWeightThenName,
  items,
  localized,
  pointer,
  type CmsClientEnv,
  type CmsPage,
  type CmsPageInput,
  creditShortfall,
  type CmsCreditCurrency,
  type CmsCreditShortfall,
};

/**
 * Selects a related collection of pages for the bulk delete operation. Planner
 * children reference their wedding by the `wedding` lect pointer.
 */
export type CollectionSelector =
  | { pointerKey: string; pointerValue: string }
  | { parentPageId: number };

function selectorFields(selector: CollectionSelector): Record<string, unknown> {
  return 'pointerKey' in selector
    ? { pointer_key: selector.pointerKey, pointer_value: selector.pointerValue }
    : { parent_id: selector.parentPageId };
}

export class CmsClient extends BaseCmsClient {
  declare credits: CmsCreditMethods['credits'];
  declare creditQuote: CmsCreditMethods['creditQuote'];
  declare chargeCredits: CmsCreditMethods['chargeCredits'];
  declare refundCredits: CmsCreditMethods['refundCredits'];
  declare reportCreditUsage: CmsCreditMethods['reportCreditUsage'];

  /** The base `call`/`json` are private, so the extensions keep their own copy of the link config. */
  private readonly link: { base: string; secret: string };
  private actingUserId: string | null = null;
  private viewerHeaders: Record<string, string> = {};

  constructor(env: CmsClientEnv) {
    super({
      cmsUrl: env.CMS_URL,
      pluginSecret: env.PLUGIN_SECRET,
      pluginId: PLUGIN_ID,
      // The wrapper adds x-acting-user-id (when set) to every base-client
      // call, so the host can charge credit costs to the signed-in admin.
      // Every call carries the plugin secret, so a redirect is never followed.
      fetcher: (input, init) => signedCmsFetch(env.PLUGIN_SECRET, input, { ...this.actingRequestInit(init), redirect: 'manual' }),
    });
    this.link = { base: (env.CMS_URL ?? '').replace(/\/+$/, ''), secret: env.PLUGIN_SECRET ?? '' };
    return withCredits(this);
  }

  /**
   * Attributes subsequent CMS calls to the signed-in admin (from the
   * `x-cms-user` summary the host forwards), so host-side credit costs are
   * charged to them. `token` is the host's proof of who they are: without it
   * the host hides team members' names and contact details. A user who may not
   * see those gets enough of each name to tell people apart.
   */
  actAs(userId: string | number | null | undefined, token?: string | null, canRevealPii = true): this {
    this.actingUserId = userId === null || userId === undefined || userId === '' ? null : String(userId);
    this.viewerHeaders = this.actingUserId === null ? {} : {
      'x-acting-user-id': this.actingUserId,
      ...(token ? { 'x-acting-user-token': token } : {}),
      ...(canRevealPii ? {} : { 'x-mask-style': 'partial' }),
    };
    return withCredits(this);
  }

  get hasActingUser(): boolean {
    return this.actingUserId !== null;
  }

  /**
   * Every page matching the query. The host clamps `/__cms/pages` to 500 rows
   * per call no matter what `limit` asks, so a plain `list()` silently
   * truncates collections past 500 — this pages by offset until the set is
   * exhausted. Planner collections are small (≤ a few hundred tasks), so no
   * backoff machinery is needed here.
   */
  async listAll(
    pageType: string,
    opts: { parentId?: number; pointer?: CmsListPointer; q?: string } = {},
  ): Promise<CmsPage[]> {
    const pages: CmsPage[] = [];
    const pageSize = 500;
    for (;;) {
      const { pages: chunk, total } = await this.list(pageType, { ...opts, limit: pageSize, offset: pages.length });
      pages.push(...chunk);
      if (!chunk.length || chunk.length < pageSize || pages.length >= total) return pages;
    }
  }

  /**
   * Server-side bulk soft-delete of a related collection (CMS `POST
   * /pages/delete-children`). Trashes the work in the CMS Worker — no child ids stream
   * back to the plugin — and repeats while the host reports more remain.
   * Returns the total trashed.
   */
  async deleteChildren(selector: CollectionSelector, pageType: string): Promise<number> {
    let total = 0;
    for (;;) {
      const response = await signedCmsFetch(this.link.secret, `${this.link.base}/__cms/pages/delete-children`, {
        redirect: 'manual',
        method: 'POST',
        headers: this.linkHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ ...selectorFields(selector), page_type: pageType }),
      });
      if (!response.ok) {
        const code = await response.text().then((text) => text.trim().slice(0, 160) || 'error').catch(() => 'error');
        throw new CmsApiError(response.status, code, 'POST', '/pages/delete-children');
      }
      const result = await response.json() as { trashed: number; done: boolean };
      total += result.trashed;
      // Guard against a non-progressing response (nothing trashed yet not done).
      if (result.done || result.trashed === 0) break;
    }
    return total;
  }

  private actingRequestInit(init?: RequestInit): RequestInit {
    if (!this.actingUserId) return init ?? {};
    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(this.viewerHeaders)) headers.set(name, value);
    // Plain object (not a Headers instance) so callers and tests that inspect
    // init.headers by key keep working.
    return { ...init, headers: Object.fromEntries(headers.entries()) };
  }

  /** Auth + attribution headers for this class's own raw /__cms fetches. */
  private linkHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      'x-plugin-id': PLUGIN_ID,
      ...this.viewerHeaders,
      ...extra,
    };
  }

}

/** The host hid this page's name and contact details. No real slug holds asterisks. */
export const isHidden = (page: CmsPage): boolean => page.slug === '***';

/** Hidden in full, although the user may see personal data: the plugin still needs its approval. */
export const needsRevealApproval = (pages: CmsPage[]): boolean => pages.some((page) => isHidden(page) && page.name === '***');

/** Charges a metered credit action, tolerating an unpriced/unavailable credits API. */
export async function chargeCreditAction(
  cms: CmsClient,
  key: string,
  quantity = 1,
  opts: { entityType?: string; entityId?: string | number; note?: string; chargeId?: string } = {},
): Promise<void> {
  if (!cms.hasActingUser || quantity <= 0) return;
  try {
    await cms.request('POST', '/credits/charge', {
      body: { key, quantity, entity_type: opts.entityType, entity_id: opts.entityId, note: opts.note, charge_id: opts.chargeId ?? crypto.randomUUID() },
    });
  } catch (error) {
    if (error instanceof CmsApiError && error.status === 402) throw error;
    console.error(`[wedding-planner] ${key} charge failed (non-blocking)`, error);
  }
}

/**
 * Lists the pages of a type that belong to a wedding. Checklist tasks, budget
 * items and rundown items group under their wedding by `lect._pointers.wedding`
 * (pointer-filtered host-side), not by parent page.
 */
export async function listByWedding(cms: CmsClient, pageType: string, weddingId: number): Promise<CmsPage[]> {
  return cms.listAll(pageType, { pointer: { key: 'wedding', value: weddingId } });
}

/**
 * Builds the value to store in a *translatable* lect field.
 *
 * Blueprint entries without an `@` prefix (`notes:textarea`, `name:text/title`)
 * are translatable, so the host stores them as a language map — a freshly
 * seeded page already carries `{"zh-hant": ""}` from `blueprintToLect`. Writing
 * a bare string there makes `attr()` stringify the object back as
 * "[object Object]" on the next read, so writes go through here and reads go
 * through `localized()`. Other languages already on the page are preserved.
 */
export function localizedInput(
  lect: Record<string, unknown> | undefined,
  key: string,
  value: string,
  lang = 'en',
): Record<string, string> {
  const current = lect?.[key];
  const existing = current && typeof current === 'object' && !Array.isArray(current)
    ? Object.fromEntries(Object.entries(current as Record<string, unknown>).map(([code, text]) => [code, String(text ?? '')]))
    : {};
  return { ...existing, [lang]: value };
}

/** `attr` normalized to a trimmed lowercase yes/no switch. */
export function isYes(lect: Record<string, unknown>, key: string): boolean {
  return attr(lect, key).trim().toLowerCase() === 'yes';
}

/** Parses a lect money field to a non-negative number (blank/invalid → 0). */
export function money(lect: Record<string, unknown>, key: string): number {
  const parsed = Number.parseFloat(attr(lect, key).replace(/[,$\s]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** Formats a number for display with thousands separators, dropping ".0". */
export function formatMoney(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** The wedding date (YYYY-MM-DD) from the wedding page's native start column. */
export function weddingDate(wedding: CmsPage): string {
  return (wedding.start ?? '').slice(0, 10);
}

/** Whole days from today (UTC) until the wedding date; negative when past. */
export function daysUntil(dateText: string, now = new Date()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(dateText)) return null;
  const target = Date.parse(`${dateText.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(target)) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target - today) / 86_400_000);
}

/** `YYYY-MM` shifted by a number of months (offset 3 → 3 months earlier). */
export function monthMinus(dateText: string, offsetMonths: number): string {
  const year = Number.parseInt(dateText.slice(0, 4), 10);
  const month = Number.parseInt(dateText.slice(5, 7), 10);
  const index = year * 12 + (month - 1) - offsetMonths;
  const outYear = Math.floor(index / 12);
  const outMonth = index - outYear * 12 + 1;
  return `${String(outYear).padStart(4, '0')}-${String(outMonth).padStart(2, '0')}`;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2027-05" → "May 2027" (invalid input echoes back unchanged). */
export function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const index = Number.parseInt(match[2], 10) - 1;
  return index >= 0 && index < 12 ? `${MONTH_NAMES[index]} ${match[1]}` : month;
}
