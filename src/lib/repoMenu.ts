// Who sees the repo / legal menu section (AppSideNav "repo" group). Repo/legal access is
// grant-based at the DB; the menu goes by role: repo staff + admins (the DB returns empty
// rows to anyone without a grant). One list, so a link to a repo screen elsewhere (the
// Simulation's repo / legal rooms) shows exactly when the menu does.
export const REPO_MENU_ROLES = ['COMPANY_REPO', 'HOLDING_REPO', 'COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'];

export const isRepoMenuRole = (role: string | null | undefined) => !!role && REPO_MENU_ROLES.includes(role);
