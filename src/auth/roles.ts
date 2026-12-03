/** The roles the app acts on. Keycloak's own (default-roles-chance, offline_access) are not among them. */
export const APP_ROLES = ["trader", "tenant-admin", "platform-admin"] as const;

export type Role = (typeof APP_ROLES)[number];

export const ROLE_LABELS: Readonly<Record<Role, string>> = {
  trader: "Trader",
  "tenant-admin": "Tenant admin",
  "platform-admin": "Platform admin",
};

const KNOWN: ReadonlySet<unknown> = new Set(APP_ROLES);

export const isRole = (value: unknown): value is Role => KNOWN.has(value);
