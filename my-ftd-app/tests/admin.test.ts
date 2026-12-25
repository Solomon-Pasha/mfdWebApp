// ---------------------------------------------------------------------------
// admin.test.ts
// The admin screen's pure rules (features/admin/lib/adminUsers.ts): who sees
// the Admin tab, which row may be disabled, the confirmation text, and what
// the search box matches. Mirrors AdminController.cs: no self-disable.
// ---------------------------------------------------------------------------

import { expect, test } from "bun:test";
import {
  adminTabVisible, canDisable, disableConfirmText, isOwnRow, userSearchFields, type AdminUser,
} from "../src/features/admin/lib/adminUsers";
import { filterBySearch } from "../src/shared/registry/search";

const me = { id: "u-admin", username: "root", isAdmin: true, createdAt: "2026-01-01T00:00:00Z" };
const row = (over: Partial<AdminUser> = {}): AdminUser => ({
  id: "u-2", username: "Alice", isAdmin: false, isDisabled: false, createdAt: "2026-02-01T00:00:00Z", ...over,
});

test("only admins see the Admin tab", () => {
  expect(adminTabVisible({ isAdmin: true })).toBe(true);
  expect(adminTabVisible({ isAdmin: false })).toBe(false);
  expect(adminTabVisible(null)).toBe(false);
  expect(adminTabVisible(undefined)).toBe(false);
});

test("your own row is recognised", () => {
  expect(isOwnRow(me, row({ id: "u-admin" }))).toBe(true);
  expect(isOwnRow(me, row())).toBe(false);
  expect(isOwnRow(null, row())).toBe(false);
});

test("an enabled account other than yours can be disabled", () => {
  expect(canDisable(me, row())).toBe(true);
});

test("you cannot disable your own row", () => {
  expect(canDisable(me, row({ id: "u-admin", isAdmin: true }))).toBe(false);
});

test("a disabled account cannot be disabled again", () => {
  expect(canDisable(me, row({ isDisabled: true }))).toBe(false);
});

test("nobody can disable when signed out", () => {
  expect(canDisable(null, row())).toBe(false);
});

test("the confirmation names the account and says what follows", () => {
  const text = disableConfirmText("Alice");
  expect(text).toContain('"Alice"');
  expect(text).toContain("signs them out everywhere");
  expect(text).toContain("can't sign in until the account is enabled again");
  expect(text).toContain("characters are kept");
});

test("search matches the name and the admin / disabled tags", () => {
  const rows = [
    row({ id: "a", username: "Alice" }),
    row({ id: "b", username: "Bob", isAdmin: true }),
    row({ id: "c", username: "Carol", isDisabled: true }),
  ];
  const names = (xs: AdminUser[]) => xs.map((r) => r.username);
  expect(names(filterBySearch(rows, "ali", userSearchFields))).toEqual(["Alice"]);
  expect(names(filterBySearch(rows, "ADMIN", userSearchFields))).toEqual(["Bob"]);
  expect(names(filterBySearch(rows, "disabled", userSearchFields))).toEqual(["Carol"]);
  expect(filterBySearch(rows, "zelda", userSearchFields)).toEqual([]);
});
