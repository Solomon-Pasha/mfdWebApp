// ---------------------------------------------------------------------------
// adminUsers.ts
// The rules the admin screen shows, kept pure so bun can test them
// (tests/admin.test.ts). Mirrors what Controllers/AdminController.cs allows:
// an admin may disable any account except their own, and may enable any
// account. The server re-checks both; these only decide which buttons show.
// Only admins see the Admin tab (adminTabVisible).
// ---------------------------------------------------------------------------

export interface AdminUser {
  id: string;
  username: string;
  isAdmin: boolean;
  isDisabled: boolean;
  createdAt: string;
}

/** The Admin tab is shown only to admins. Everyone else never sees it. */
export function adminTabVisible(user: { isAdmin: boolean } | null | undefined): boolean {
  return user?.isAdmin === true;
}

/** True for the signed-in admin's own row (no Disable button; the server refuses it). */
export function isOwnRow(me: { id: string } | null, row: AdminUser): boolean {
  return !!me && me.id === row.id;
}

/** Disable is offered on other accounts that are still enabled. */
export function canDisable(me: { id: string } | null, row: AdminUser): boolean {
  return !!me && !isOwnRow(me, row) && !row.isDisabled;
}

/** What the confirmation asks before a disable. */
export function disableConfirmText(username: string): string {
  return `Disable "${username}"? This signs them out everywhere at once. ` +
    "They can't sign in until the account is enabled again. Their characters are kept.";
}

/** Text the search box matches against: name, admin and disabled tags. */
export function userSearchFields(row: AdminUser): (string | null)[] {
  return [row.username, row.isAdmin ? "admin" : null, row.isDisabled ? "disabled" : null];
}
