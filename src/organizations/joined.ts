import type { MemberRole } from "../api/tenants";

/** What a join or the new organization page hands over to the profile in the location's state. */
export interface JoinedState {
  role?: MemberRole;
  tenantId?: string;
  /** The shared market the user joined for: the switch goes on to it instead of back to the profile. */
  marketId?: string;
  /** The name of an organization just created. */
  created?: string;
  /** Whether the user was a member already, so the invite changed nothing; missing when the list could not tell. */
  already?: boolean;
  /** This history entry moved the session once; coming back to it must not undo a switch made since. */
  moved?: boolean;
}

/** The hand-off of a join or a new organization in a location's state, or null. */
export const joinedOf = (locationState: unknown): JoinedState | null => (locationState as { joined?: JoinedState } | null)?.joined ?? null;
