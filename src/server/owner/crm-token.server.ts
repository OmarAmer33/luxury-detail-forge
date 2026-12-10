// The owner app's own connection to the CRM. This is the only place its secret
// is read, and it is never the website booking form's secret: that one carries
// only what the form needs, and sharing it is what made the app's reads fail.
// There is no fallback to it. tests/owner-crm-token.test.ts holds both rules.
export const DASHBOARD_TOKEN_NAME = "GHL_DASHBOARD_TOKEN";

/** The app has not been given its connection. Different from the CRM refusing it. */
export class CrmNotConnected extends Error {
  constructor() {
    super("The owner app's CRM connection is not set");
    this.name = "CrmNotConnected";
  }
}

/** The owner app's token, or undefined when it has not been set. */
export function dashboardToken(): string | undefined {
  const token = process.env[DASHBOARD_TOKEN_NAME]?.trim();
  return token ? token : undefined;
}
