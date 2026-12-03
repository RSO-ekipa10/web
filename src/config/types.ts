/** What /config.json, served next to the app, holds. It is public on purpose: no secret belongs in it. */
export interface AppConfig {
  /** The Keycloak realm that issues the tokens, e.g. https://chance.example/realms/chance. */
  readonly issuer: string;
  /** The realm's public client for this app (code flow with PKCE). */
  readonly clientId: string;
  /** Goes in front of every API path; "" keeps the calls on this origin, behind the gateway. */
  readonly apiBase: string;
  /** Return page after a paid deposit: the path of payments' DEPOSIT_SUCCESS_URL. */
  readonly depositSuccessPath: string;
  /** Return page after a declined deposit: the path of payments' DEPOSIT_CANCEL_URL. */
  readonly depositCancelPath: string;
}
