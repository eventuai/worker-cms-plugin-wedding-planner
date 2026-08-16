// Timeline: the whole-picture project view of a wedding. Turns the countdown
// checklist into a workload chart (how much work lands in each month), category
// swimlanes (which workstreams run when), and the pace needed to finish before
// the big day. Read-only — every element links back into the checklist.

import {
  ADMIN_BASE,
  CmsClient,
  attr,
  isYes,
  listByWedding,
  monthLabel,
  type CmsPage,
} from './cms';
import { CATEGORIES, categoryColor } from './catalog';
import { adminView } from './templates/views';
import { weddingContext, weddingHeader } from './wedding';
import type { WeddingAdminAccess } from './permissions';

/** Plot height of the workload chart, in px. Bars are sized against it. */
const CHART_HEIGHT = 140;
/** A non-empty stack segment never collapses to an invisible sliver. */
const MIN_SEGMENT = 4;
/** Swimlane dot diameter range, in px. */
const DOT_MIN = 8;
const DOT_MAX = 18;
/** Guard against a stray far-future/far-past due month blowing the axis up. */
const MAX_COLUMNS = 48;

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Bar colors keyed by where a month sits relative to today. */
const PHASE_COLOR = { past: '#e11d48', current: '#f59e0b', future: '#4f46e5' } as const;
const DONE_COLOR = '#a7f3d0';

type Phase = keyof typeof PHASE_COLOR;

// ── Month arithmetic ──────────────────────────────────────────────────────────

/** `YYYY-MM` → a sortable absolute month number, or null when unparseable. */
export function monthIndex(month: string): number | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const value = Number.parseInt(match[2], 10);
  if (value < 1 || value > 12) return null;
  return Number.parseInt(match[1], 10) * 12 + (value - 1);
}

function monthFromIndex(index: number): string {
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

/** The current month in UTC, matching how `daysUntil` measures "today". */
export function currentMonth(now = new Date()): string {
  return `${String(now.getUTCFullYear()).padStart(4, '0')}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

// ── Summary (shared with the dashboard card) ──────────────────────────────────

export interface TimelineSummary {
  total: number;
  done: number;
  remaining: number;
  percent: number;
  /** Not done, in a month already behind us. */
  overdue: number;
  /** Not done, due in the current month. */
  dueThisMonth: number;
  /** Tasks with no due month set yet. */
  undated: number;
  /** Months from today up to and including the wedding month; 0 once it passes. */
  monthsLeft: number;
  /** Tasks per month needed to clear the remaining work before the wedding. */
  pace: number;
  /** Heaviest month on the chart. */
  peakMonth: string;
  peakCount: number;
}

export function summarize(tasks: CmsPage[], weddingDate: string, now = new Date()): TimelineSummary {
  const nowIndex = monthIndex(currentMonth(now));
  const weddingIndex = monthIndex(weddingDate.slice(0, 7));

  let done = 0;
  let overdue = 0;
  let dueThisMonth = 0;
  let undated = 0;
  const perMonth = new Map<string, number>();

  for (const task of tasks) {
    const complete = isYes(task.lect, 'done');
    if (complete) done += 1;
    const month = attr(task.lect, 'due');
    const index = monthIndex(month);
    if (index === null) {
      undated += 1;
      continue;
    }
    perMonth.set(month, (perMonth.get(month) ?? 0) + 1);
    if (complete || nowIndex === null) continue;
    if (index < nowIndex) overdue += 1;
    else if (index === nowIndex) dueThisMonth += 1;
  }

  let peakMonth = '';
  let peakCount = 0;
  for (const [month, count] of perMonth) {
    if (count > peakCount) {
      peakMonth = month;
      peakCount = count;
    }
  }

  const remaining = tasks.length - done;
  const monthsLeft = nowIndex !== null && weddingIndex !== null && weddingIndex >= nowIndex
    ? weddingIndex - nowIndex + 1
    : 0;

  return {
    total: tasks.length,
    done,
    remaining,
    percent: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
    overdue,
    dueThisMonth,
    undated,
    monthsLeft,
    pace: monthsLeft > 0 ? Math.ceil(remaining / monthsLeft) : remaining,
    peakMonth,
    peakCount,
  };
}

// ── View ──────────────────────────────────────────────────────────────────────

interface MonthColumn {
  month: string;
  label: string;
  shortLabel: string;
  yearLabel: string;
  total: number;
  done: number;
  remaining: number;
  doneHeight: number;
  remainingHeight: number;
  remainingColor: string;
  phase: Phase;
  isCurrent: boolean;
  isWeddingMonth: boolean;
  href: string;
}

interface LaneCell {
  total: number;
  done: number;
  size: number;
  filled: boolean;
  lineLeft: boolean;
  lineRight: boolean;
  label: string;
  href: string;
}

interface Lane {
  labelKey: string;
  color: string;
  total: number;
  done: number;
  percent: number;
  cells: LaneCell[];
}

function checklistHref(weddingId: number, month = '', category = ''): string {
  const params = new URLSearchParams();
  if (month) params.set('month', month);
  if (category) params.set('cat', category);
  const query = params.toString();
  return `${ADMIN_BASE}/weddings/${weddingId}/checklist${query ? `?${query}` : ''}`;
}

export async function timelineView(
  cms: CmsClient,
  views: Fetcher,
  weddingId: number,
  url: URL,
  jsonOnly = false,
  _access?: WeddingAdminAccess,
): Promise<Response> {
  const ctx = await weddingContext(cms, weddingId);
  if (!ctx) return new Response('not found', { status: 404 });

  const tasks = await listByWedding(cms, 'wedding_task', weddingId);
  const summary = summarize(tasks, ctx.date);
  const nowMonth = currentMonth();
  const nowIndex = monthIndex(nowMonth);
  const weddingMonth = ctx.date.slice(0, 7);
  const weddingIndex = monthIndex(weddingMonth);

  // Bucket the dated tasks by month, and by month within each category.
  const byMonth = new Map<string, CmsPage[]>();
  for (const task of tasks) {
    const month = attr(task.lect, 'due');
    if (monthIndex(month) === null) continue;
    byMonth.set(month, [...(byMonth.get(month) ?? []), task]);
  }

  const months = axisMonths([...byMonth.keys()], weddingIndex);
  const columns = months.map((month, position) => {
    const group = byMonth.get(month) ?? [];
    const index = monthIndex(month) as number;
    const done = group.filter((task) => isYes(task.lect, 'done')).length;
    const phase: Phase = nowIndex === null ? 'future'
      : index < nowIndex ? 'past'
      : index === nowIndex ? 'current'
      : 'future';
    return {
      month,
      label: monthLabel(month),
      shortLabel: MONTH_SHORT[index % 12],
      // The year is only worth repeating when it changes (or on the far left).
      yearLabel: position === 0 || index % 12 === 0 ? String(Math.floor(index / 12)) : '',
      total: group.length,
      done,
      remaining: group.length - done,
      doneHeight: 0,
      remainingHeight: 0,
      remainingColor: PHASE_COLOR[phase],
      phase,
      isCurrent: month === nowMonth,
      isWeddingMonth: month === weddingMonth,
      href: checklistHref(weddingId, month),
    } satisfies MonthColumn;
  });

  const peak = columns.reduce((max, column) => Math.max(max, column.total), 0);
  for (const column of columns) {
    column.doneHeight = segmentHeight(column.done, peak);
    column.remainingHeight = segmentHeight(column.remaining, peak);
  }

  const lanes = buildLanes(tasks, months, weddingId);

  // The dashed marker showing the tasks-per-month pace still to be sustained.
  const paceHeight = peak > 0 ? Math.min(CHART_HEIGHT, Math.round((summary.pace / peak) * CHART_HEIGHT)) : 0;

  return adminView(views, `Timeline — ${ctx.wedding.name}`, 'timeline', {
    ...weddingHeader(ctx),
    ...summary,
    peakMonthLabel: summary.peakMonth ? monthLabel(summary.peakMonth) : '',
    chartHeight: CHART_HEIGHT,
    columnWidth: columns.length > 18 ? 30 : 40,
    columns,
    lanes,
    paceHeight,
    showPaceLine: summary.pace > 0 && paceHeight > 0 && summary.monthsLeft > 0,
    doneColor: DONE_COLOR,
    pastColor: PHASE_COLOR.past,
    currentColor: PHASE_COLOR.current,
    futureColor: PHASE_COLOR.future,
    undatedHref: summary.undated ? checklistHref(weddingId, 'none') : '',
    overdueHref: summary.overdue ? `${checklistHref(weddingId)}?state=todo` : '',
    hasTasks: tasks.length > 0,
  }, jsonOnly);
}

/**
 * The chart's x-axis: every month between the earliest task and the wedding,
 * so empty months stay visible as gaps in the workload rather than closing up.
 */
function axisMonths(taskMonths: string[], weddingIndex: number | null): string[] {
  const indices = taskMonths
    .map((month) => monthIndex(month))
    .filter((index): index is number => index !== null);
  if (weddingIndex !== null) indices.push(weddingIndex);
  if (!indices.length) return [];

  const last = Math.max(...indices);
  // Clamp from the left so the wedding month always survives the guard.
  const first = Math.max(Math.min(...indices), last - (MAX_COLUMNS - 1));
  const months: string[] = [];
  for (let index = first; index <= last; index += 1) months.push(monthFromIndex(index));
  return months;
}

function segmentHeight(count: number, peak: number): number {
  if (count <= 0 || peak <= 0) return 0;
  return Math.max(MIN_SEGMENT, Math.round((count / peak) * CHART_HEIGHT));
}

/** One swimlane per category that actually has tasks, in catalog order. */
function buildLanes(tasks: CmsPage[], months: string[], weddingId: number): Lane[] {
  const positions = new Map(months.map((month, index) => [month, index]));
  const byCategory = new Map<string, CmsPage[]>();
  for (const task of tasks) {
    const category = attr(task.lect, 'category') || 'others';
    byCategory.set(category, [...(byCategory.get(category) ?? []), task]);
  }

  const ordered = [...byCategory.keys()].sort((a, b) => categoryIndex(a) - categoryIndex(b));
  const counts = ordered.map((category) => monthCounts(byCategory.get(category) ?? [], positions, months.length));
  const heaviestCell = counts.reduce(
    (max, row) => row.reduce((rowMax, cell) => Math.max(rowMax, cell.total), max),
    0,
  );

  return ordered.map((category, laneIndex) => {
    const group = byCategory.get(category) ?? [];
    const row = counts[laneIndex];
    const first = row.findIndex((cell) => cell.total > 0);
    const last = row.reduce((found, cell, index) => (cell.total > 0 ? index : found), -1);
    const done = group.filter((task) => isYes(task.lect, 'done')).length;
    const color = categoryColor(category);

    return {
      labelKey: `wedding_planner.categories.${category}`,
      color,
      total: group.length,
      done,
      percent: group.length ? Math.round((done / group.length) * 100) : 0,
      cells: row.map((cell, index) => ({
        total: cell.total,
        done: cell.done,
        size: cell.total ? dotSize(cell.total, heaviestCell) : 0,
        filled: cell.total > 0 && cell.done === cell.total,
        // Half-cell rules join into one continuous span across the lane.
        lineLeft: first !== -1 && index > first && index <= last,
        lineRight: first !== -1 && index >= first && index < last,
        label: `${monthLabel(months[index])} · ${cell.done}/${cell.total}`,
        href: cell.total ? checklistHref(weddingId, months[index], category) : '',
      })),
    } satisfies Lane;
  });
}

function monthCounts(
  tasks: CmsPage[],
  positions: Map<string, number>,
  length: number,
): Array<{ total: number; done: number }> {
  const row = Array.from({ length }, () => ({ total: 0, done: 0 }));
  for (const task of tasks) {
    const position = positions.get(attr(task.lect, 'due'));
    if (position === undefined) continue;
    row[position].total += 1;
    if (isYes(task.lect, 'done')) row[position].done += 1;
  }
  return row;
}

function dotSize(count: number, heaviest: number): number {
  if (heaviest <= 1) return DOT_MIN;
  return DOT_MIN + Math.round(((count - 1) / (heaviest - 1)) * (DOT_MAX - DOT_MIN));
}

function categoryIndex(key: string): number {
  const index = CATEGORIES.findIndex((category) => category.key === key);
  return index === -1 ? CATEGORIES.length : index;
}
