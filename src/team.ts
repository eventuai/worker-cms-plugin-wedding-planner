// Wedding team: project members, suggested planning roles and task ownership.

import {
  ADMIN_BASE,
  attr,
  CmsClient,
  compareByWeightThenName,
  isHidden,
  isYes,
  listByWedding,
  localized,
  localizedInput,
  needsRevealApproval,
  pointer,
  type CmsPage
} from './cms';
import { adminView } from './templates/views';
import { PLANNING_ROLES, planningRole, roleOptions } from './roles';
import { redirect } from '@lionrockjs/worker-cms-plugin';
import {
  formText,
  weddingContext,
  weddingHeader,
  withFlash,
} from './wedding';
import type { WeddingAdminAccess } from './permissions';

export async function teamView(
  cms: CmsClient,
  views: Fetcher,
  weddingId: number,
  url: URL,
  jsonOnly = false,
  access?: WeddingAdminAccess,
): Promise<Response> {
  const ctx = await weddingContext(cms, weddingId);
  if (!ctx) return new Response('not found', { status: 404 });
  const canEdit = access?.canEdit ?? true;

  const [members, tasks] = await Promise.all([
    listByWedding(cms, 'wedding_member', weddingId),
    listByWedding(cms, 'wedding_task', weddingId),
  ]);
  members.sort(compareByWeightThenName);

  return adminView(views, `Team — ${ctx.wedding.name}`, 'team', {
    ...weddingHeader(ctx),
    flash: url.searchParams.get('flash') ?? '',
    canEdit,
    needsRevealApproval: needsRevealApproval(members),
    newHref: canEdit ? `${ADMIN_BASE}/weddings/${weddingId}/team/new` : '',
    unassignedCount: tasks.filter((task) => !isYes(task.lect, 'done') && !pointer(task.lect, 'assignee')).length,
    unassignedHref: `${ADMIN_BASE}/weddings/${weddingId}/checklist?owner=none&state=todo`,
    members: members.map((member) => {
      const assigned = tasks.filter((task) => pointer(task.lect, 'assignee') === String(member.id));
      return {
        id: member.id,
        name: member.name,
        roleLabelKey: `wedding_planner.roles.${planningRole(attr(member.lect, 'role'))}.label`,
        responsibilities: localized(member.lect, 'responsibilities'),
        email: attr(member.lect, 'email'),
        phone: attr(member.lect, 'phone'),
        taskTotal: assigned.length,
        taskOpen: assigned.filter((task) => !isYes(task.lect, 'done')).length,
        taskHref: `${ADMIN_BASE}/weddings/${weddingId}/checklist?owner=${member.id}`,
        editHref: canEdit ? `${ADMIN_BASE}/weddings/${weddingId}/team/${member.id}` : '',
      };
    }),
    suggestions: PLANNING_ROLES.map((role) => ({
      ...role,
      addHref: canEdit ? `${ADMIN_BASE}/weddings/${weddingId}/team/new?role=${role.key}` : '',
    })),
  }, jsonOnly);
}

export async function memberForm(
  cms: CmsClient,
  views: Fetcher,
  weddingId: number,
  memberId: number | null,
  url: URL,
  jsonOnly = false,
): Promise<Response> {
  const ctx = await weddingContext(cms, weddingId);
  if (!ctx) return new Response('not found', { status: 404 });

  let member: CmsPage | null = null;
  if (memberId) {
    member = await memberForWedding(cms, weddingId, memberId);
    if (!member) return new Response('not found', { status: 404 });
  }

  const selectedRole = member
    ? planningRole(attr(member.lect, 'role'))
    : planningRole(url.searchParams.get('role') ?? 'planner');
  const base = `${ADMIN_BASE}/weddings/${weddingId}/team`;
  return adminView(views, member ? `Edit member — ${member.name}` : 'New team member', 'member-form', {
    ...weddingHeader(ctx),
    isNew: !member,
    flash: url.searchParams.get('flash') ?? '',
    action: member ? `${base}/${member.id}` : `${base}/new`,
    backHref: base,
    deleteAction: member ? `${base}/${member.id}/delete` : '',
    detailsHidden: !!member && isHidden(member),
    needsRevealApproval: !!member && needsRevealApproval([member]),
    name: member?.name ?? '',
    email: member ? attr(member.lect, 'email') : '',
    phone: member ? attr(member.lect, 'phone') : '',
    responsibilities: member ? localized(member.lect, 'responsibilities') : '',
    notes: member ? localized(member.lect, 'notes') : '',
    roles: roleOptions(selectedRole),
    suggestionKey: `wedding_planner.roles.${selectedRole}.responsibilities`,
  }, jsonOnly);
}

export async function createMember(request: Request, cms: CmsClient, weddingId: number): Promise<Response> {
  const wedding = await cms.get(weddingId);
  if (wedding.page_type !== 'wedding') return new Response('not found', { status: 404 });
  const form = await request.formData();
  const name = formText(form, 'name');
  const role = planningRole(formText(form, 'role'));
  if (!name) return redirect(`${ADMIN_BASE}/weddings/${weddingId}/team/new?role=${role}`);

  await cms.create({
    page_type: 'wedding_member',
    name,
    slug: `member-${crypto.randomUUID()}`,
    weight: 10_000,
    lect: {
      _type: 'wedding_member',
      name: { en: name },
      role,
      email: formText(form, 'email'),
      phone: formText(form, 'phone'),
      responsibilities: localizedInput(undefined, 'responsibilities', formText(form, 'responsibilities')),
      notes: localizedInput(undefined, 'notes', formText(form, 'notes')),
      _pointers: { wedding: String(weddingId) },
    },
  });

  return redirect(withFlash(`${ADMIN_BASE}/weddings/${weddingId}/team`, 'wedding_planner.flash.member_created'));
}

export async function updateMember(
  request: Request,
  cms: CmsClient,
  weddingId: number,
  memberId: number,
): Promise<Response> {
  const member = await memberForWedding(cms, weddingId, memberId);
  if (!member) return new Response('not found', { status: 404 });
  const form = await request.formData();
  const details = { name: formText(form, 'name'), email: formText(form, 'email'), phone: formText(form, 'phone') };
  // The form could not show these, so a blank one means "leave as it is".
  const kept = (key: keyof typeof details) => !details[key] && (key === 'name' || form.has('details_hidden'));

  await cms.update(memberId, {
    ...(kept('name') ? {} : { name: details.name }),
    lect: {
      ...(kept('name') ? {} : { name: { en: details.name } }),
      role: planningRole(formText(form, 'role')),
      ...(kept('email') ? {} : { email: details.email }),
      ...(kept('phone') ? {} : { phone: details.phone }),
      responsibilities: localizedInput(member.lect, 'responsibilities', formText(form, 'responsibilities')),
      notes: localizedInput(member.lect, 'notes', formText(form, 'notes')),
    },
  });

  return redirect(withFlash(`${ADMIN_BASE}/weddings/${weddingId}/team`, 'wedding_planner.flash.member_updated'));
}

export async function deleteMember(cms: CmsClient, weddingId: number, memberId: number): Promise<Response> {
  const member = await memberForWedding(cms, weddingId, memberId);
  if (!member) return new Response('not found', { status: 404 });
  const assignedTasks = await listByWedding(cms, 'wedding_task', weddingId);
  if (assignedTasks.some((task) => pointer(task.lect, 'assignee') === String(memberId))) {
    return redirect(withFlash(`${ADMIN_BASE}/weddings/${weddingId}/team/${memberId}`, 'wedding_planner.flash.member_in_use'));
  }
  await cms.remove(memberId);
  return redirect(withFlash(`${ADMIN_BASE}/weddings/${weddingId}/team`, 'wedding_planner.flash.member_deleted'));
}

async function memberForWedding(cms: CmsClient, weddingId: number, memberId: number): Promise<CmsPage | null> {
  const member = await cms.get(memberId);
  if (member.page_type !== 'wedding_member' || pointer(member.lect, 'wedding') !== String(weddingId)) return null;
  return member;
}

/** Only a member of this wedding may be assigned to one of its tasks. */
export async function assigneeFromForm(cms: CmsClient, weddingId: number, form: FormData): Promise<string> {
  const value = formText(form, 'assignee');
  if (!/^\d+$/.test(value)) return '';
  return await memberForWedding(cms, weddingId, Number(value)) ? value : '';
}
