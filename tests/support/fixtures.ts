import type { Me, Member, Tenant } from "../../src/api/tenants";
import { contractHandler, reply } from "./contract";
import { oidcUser } from "./fake-oidc";

export const TENANT_ID = "3f2c1d3e-8a7b-4c1d-9e2f-5a6b7c8d9e0f";
export const USER_ID = "b1c2d3e4-0000-4000-8000-000000000001";
export const OTHER_TENANT_ID = "7d6c5b4a-1f2e-4d3c-8b9a-0e1f2a3b4c5d";
export const INVITE_CODE = "inv-fedcba9876543210";
const CREATED_AT = "2026-11-11T10:00:00Z";

/** Sessions of the four kinds of user the shell tells apart. */
export const traderOidc = () => oidcUser({ sub: USER_ID, roles: ["trader"], organization: [TENANT_ID] });
export const tenantAdminOidc = () => oidcUser({ sub: USER_ID, roles: ["tenant-admin"], organization: [TENANT_ID] });
export const platformAdminOidc = () => oidcUser({ sub: USER_ID, roles: ["platform-admin"] });
export const newcomerOidc = () => oidcUser({ sub: USER_ID });

/** GET /v1/me of a user whose token and database agree; a test overrides what it needs. */
export const me = (overrides: Partial<Me> = {}): Me => ({
  userId: USER_ID,
  tenantId: TENANT_ID,
  role: "trader",
  tokenTenantId: TENANT_ID,
  tokenNeedsRefresh: false,
  identityPending: false,
  ...overrides,
});

export const tenant = (overrides: Partial<Tenant> = {}): Tenant => ({
  id: TENANT_ID,
  name: "Acme Traders",
  slug: "acme-traders",
  status: "active",
  createdBy: USER_ID,
  createdAt: CREATED_AT,
  ...overrides,
});

export const member = (overrides: Partial<Member> = {}): Member => ({ userId: "member-1", role: "trader", joinedAt: CREATED_AT, ...overrides });

const emptyPage = () => reply(200, { items: [], nextCursor: null });

/** Calm answers to what the pages read on their own, for tests about something else. */
export const quietHandlers = () => [
  contractHandler("getMe", () => reply(200, me())),
  contractHandler("listTenants", emptyPage),
  contractHandler("listMembers", emptyPage),
];
