// Suggested wedding-project roles. The keys are stored in lect while labels
// and responsibility guidance are translated by the admin client view.

export type PlanningRoleKey =
  | 'couple'
  | 'planner'
  | 'maid_of_honor'
  | 'best_man'
  | 'bridesmaid'
  | 'groomsman'
  | 'bride_parent'
  | 'groom_parent'
  | 'finance_lead'
  | 'guest_lead'
  | 'day_coordinator';

export interface PlanningRole {
  key: PlanningRoleKey;
  labelKey: string;
  responsibilityKey: string;
}

export const PLANNING_ROLES: PlanningRole[] = [
  { key: 'couple', labelKey: 'wedding_planner.roles.couple.label', responsibilityKey: 'wedding_planner.roles.couple.responsibilities' },
  { key: 'planner', labelKey: 'wedding_planner.roles.planner.label', responsibilityKey: 'wedding_planner.roles.planner.responsibilities' },
  { key: 'maid_of_honor', labelKey: 'wedding_planner.roles.maid_of_honor.label', responsibilityKey: 'wedding_planner.roles.maid_of_honor.responsibilities' },
  { key: 'best_man', labelKey: 'wedding_planner.roles.best_man.label', responsibilityKey: 'wedding_planner.roles.best_man.responsibilities' },
  { key: 'bridesmaid', labelKey: 'wedding_planner.roles.bridesmaid.label', responsibilityKey: 'wedding_planner.roles.bridesmaid.responsibilities' },
  { key: 'groomsman', labelKey: 'wedding_planner.roles.groomsman.label', responsibilityKey: 'wedding_planner.roles.groomsman.responsibilities' },
  { key: 'bride_parent', labelKey: 'wedding_planner.roles.bride_parent.label', responsibilityKey: 'wedding_planner.roles.bride_parent.responsibilities' },
  { key: 'groom_parent', labelKey: 'wedding_planner.roles.groom_parent.label', responsibilityKey: 'wedding_planner.roles.groom_parent.responsibilities' },
  { key: 'finance_lead', labelKey: 'wedding_planner.roles.finance_lead.label', responsibilityKey: 'wedding_planner.roles.finance_lead.responsibilities' },
  { key: 'guest_lead', labelKey: 'wedding_planner.roles.guest_lead.label', responsibilityKey: 'wedding_planner.roles.guest_lead.responsibilities' },
  { key: 'day_coordinator', labelKey: 'wedding_planner.roles.day_coordinator.label', responsibilityKey: 'wedding_planner.roles.day_coordinator.responsibilities' },
];

const ROLE_KEYS = new Set<string>(PLANNING_ROLES.map((role) => role.key));

export function planningRole(value: string, fallback: PlanningRoleKey = 'planner'): PlanningRoleKey {
  return ROLE_KEYS.has(value) ? value as PlanningRoleKey : fallback;
}

export function roleOptions(selected = ''): Array<PlanningRole & { selected: boolean }> {
  return PLANNING_ROLES.map((role) => ({ ...role, selected: role.key === selected }));
}

/** Sensible first owner for a task workstream; every task remains assignable. */
export function recommendedRoleForCategory(category: string): PlanningRoleKey {
  switch (category) {
    case 'gown':
    case 'beauty':
      return 'maid_of_honor';
    case 'venue':
    case 'services':
    case 'photo':
      return 'planner';
    case 'bigday':
      return 'day_coordinator';
    case 'others':
      return 'couple';
    default:
      return 'couple';
  }
}
