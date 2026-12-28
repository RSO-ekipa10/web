import type { ApiClient, Page } from "./types";

// Requests and answers of the tenants service; contracts/tenants.openapi.yaml is the truth.

export type MemberRole = "trader" | "tenant-admin";

export const MEMBER_ROLES: readonly MemberRole[] = ["trader", "tenant-admin"];

export const MEMBER_ROLE_LABELS: Record<MemberRole, string> = { trader: "Trader", "tenant-admin": "Tenant admin" };

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  status: "active" | "suspended";
  /** The user who created it, its first tenant admin. */
  createdBy: string;
  createdAt: string;
  statusVersion: number;
  suspendedAt: string | null;
  suspendedReason: string | null;
}

export type TenantStatus = Tenant["status"];

/** A row of the platform admin's list. */
export interface TenantListItem extends Tenant {
  memberCount: number;
}

export interface Invite {
  /** Names the invite in the list and to revoke it; nobody can join with it. */
  id: string;
  /** Shown once, in the answer that makes the invite. */
  code: string;
  role: MemberRole;
  maxUses: number;
  expiresAt: string;
}

/** An invite that still lets somebody in, as the list has it: never with its code. */
export interface OpenInvite {
  id: string;
  role: MemberRole;
  usesLeft: number;
  expiresAt: string;
  /** The user id of the tenant admin who made it. */
  createdBy: string;
  createdAt: string;
}

/** The creator is the new tenant's tenant admin from the start. */
export interface CreateTenantResponse {
  tenant: Tenant;
  membership: Membership;
}

export interface Me {
  userId: string;
  tenantId: string | null;
  role: MemberRole | null;
  /** A suspended tenant can be read, not changed. */
  tenantStatus: TenantStatus | null;
  tokenTenantId: string | null;
  tokenNeedsRefresh: boolean;
  identityPending: boolean;
}

/** One of the caller's organizations (GET /v1/me/organizations). */
export interface MyOrganization {
  alias: string;
  tenantId: string;
  name: string;
  slug: string;
  role: MemberRole;
  joinedAt: string;
  status: TenantStatus;
}

export interface Member {
  userId: string;
  role: MemberRole;
  joinedAt: string;
}

export interface Membership {
  tenantId: string;
  userId: string;
  role: MemberRole;
  joinedAt: string;
  updatedAt: string;
}

export interface AcceptInviteResponse {
  tenantId: string;
  role: MemberRole;
}

export interface CreateInviteRequest {
  role: MemberRole;
  maxUses: number;
  expiresInHours: number;
}

// The contract's limits, checked by the forms before anything is sent.
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
export const TENANT_NAME_MAX = 100;
export const INVITE_CODE_MIN = 16;
export const INVITE_CODE_MAX = 128;
export const INVITE_MAX_USES = { min: 1, max: 100, default: 1 } as const;
export const INVITE_EXPIRY_HOURS = { min: 1, max: 720, default: 168 } as const;

const cursorQuery = (cursor: string | null): { cursor: string } | undefined => (cursor ? { cursor } : undefined);
const segment = encodeURIComponent;

export const getMe = (api: ApiClient, signal?: AbortSignal): Promise<Me> => api.get<Me>("/v1/me", undefined, signal);

export const SUSPEND_REASON_MAX = 500;

export const listTenants = (api: ApiClient, cursor: string | null, signal?: AbortSignal, status?: TenantStatus): Promise<Page<TenantListItem>> =>
  api.get<Page<TenantListItem>>("/v1/tenants", { ...cursorQuery(cursor), ...(status ? { status } : {}) }, signal);

export const suspendTenant = (api: ApiClient, tenantId: string, reason: string): Promise<Tenant> =>
  api.post<Tenant>(`/v1/tenants/${segment(tenantId)}/suspend`, { reason });

export const reactivateTenant = (api: ApiClient, tenantId: string): Promise<Tenant> => api.post<Tenant>(`/v1/tenants/${segment(tenantId)}/reactivate`);

export const createTenant = (api: ApiClient, body: { name: string; slug: string }): Promise<CreateTenantResponse> =>
  api.post<CreateTenantResponse>("/v1/tenants", body);

/** The code goes in the body: an address ends up in access logs, and whoever reads the code there can join. */
export const acceptInvite = (api: ApiClient, code: string): Promise<AcceptInviteResponse> => api.post<AcceptInviteResponse>("/v1/invites/accept", { code });

export interface ShareJoinResponse {
  alias: string;
  tenantId: string;
  name: string;
  marketId: string;
  role: MemberRole;
  /** False for a caller who was a member already. */
  joined: boolean;
}

/**
 * Joins the organization of a shared market as a trader. For a member, and for a link meant for members only, it writes
 * nothing: tenants then only says which membership there is, or 403. The token is a secret and stays in the body.
 */
export const joinByShareLink = (api: ApiClient, token: string, signal?: AbortSignal): Promise<ShareJoinResponse> =>
  api.post<ShareJoinResponse>("/v1/share-joins", { token }, signal ? { signal } : {});

export const createInvite = (api: ApiClient, tenantId: string, body: CreateInviteRequest): Promise<Invite> =>
  api.post<Invite>(`/v1/tenants/${segment(tenantId)}/invites`, body);

/** Oldest first, without those used up or expired. */
export const listInvites = (api: ApiClient, tenantId: string, cursor: string | null, signal?: AbortSignal): Promise<Page<OpenInvite>> =>
  api.get<Page<OpenInvite>>(`/v1/tenants/${segment(tenantId)}/invites`, cursorQuery(cursor), signal);

/** Also in a suspended tenant. Repeating it changes nothing. */
export async function revokeInvite(api: ApiClient, tenantId: string, inviteId: string): Promise<void> {
  await api.request(`/v1/tenants/${segment(tenantId)}/invites/${segment(inviteId)}`, { method: "DELETE" });
}

export const listMembers = (
  api: ApiClient,
  tenantId: string,
  cursor: string | null,
  signal?: AbortSignal,
  filter: { role?: MemberRole; limit?: number } = {},
): Promise<Page<Member>> => api.get<Page<Member>>(`/v1/tenants/${segment(tenantId)}/members`, { ...cursorQuery(cursor), ...filter }, signal);

/** identityPending: the identity provider may still lack one of the memberships, so signing in to it can fail. */
export interface MyOrganizationPage extends Page<MyOrganization> {
  identityPending: boolean;
}

export const listMyOrganizations = (api: ApiClient, cursor: string | null = null, signal?: AbortSignal): Promise<MyOrganizationPage> =>
  api.get<MyOrganizationPage>("/v1/me/organizations", { limit: 100, ...cursorQuery(cursor) }, signal);

// A page holds 100; ten pages are far more organizations than a person joins, and a runaway cursor stops here.
const MAX_PAGES = 10;

/** Every membership of the caller, all pages in one. */
export async function listAllMyOrganizations(api: ApiClient, signal?: AbortSignal): Promise<{ organizations: MyOrganization[]; identityPending: boolean }> {
  const organizations: MyOrganization[] = [];
  let identityPending = false;
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await listMyOrganizations(api, cursor, signal);
    organizations.push(...result.items);
    identityPending = identityPending || result.identityPending;
    cursor = result.nextCursor;
    if (cursor === null) break;
  }
  return { organizations, identityPending };
}

export const changeMemberRole = (api: ApiClient, tenantId: string, userId: string, role: MemberRole): Promise<Membership> =>
  api.put<Membership>(`/v1/tenants/${segment(tenantId)}/members/${segment(userId)}/role`, { role });
