import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

const secretSelector = (name) =>
  `Literal[value='${name}'], Identifier[name='${name}'], TemplateElement[value.raw=/${name}/]`;
const bookingSecret = {
  selector: secretSelector("GHL_PRIVATE_INTEGRATION_TOKEN"),
  message:
    "Only the booking endpoint may read the booking form's CRM secret. The owner app reads its own through dashboardToken() (see AGENTS.md).",
};
const dashboardSecret = {
  selector: secretSelector("GHL_DASHBOARD_TOKEN"),
  message:
    "Read the owner app's CRM secret only through dashboardToken() in crm-token.server.ts; the booking form never uses it.",
};

// Texts and emails leave through src/server/outbound/send-gate.server.ts and
// nowhere else, so the send allow-list cannot be skipped. The provider
// addresses (and Wave's own "send" mutations) may not appear in any other file.
const PROVIDER_SEND = "conversations\\/messages|api\\.resend\\.com|\\b(estimate|invoice)Send\\b";
const providerSend = {
  selector: `Literal[value=/${PROVIDER_SEND}/], TemplateElement[value.raw=/${PROVIDER_SEND}/]`,
  message:
    "Only src/server/outbound/send-gate.server.ts may call a message provider. Send through clearSms/postSms or sendEmail there (see AGENTS.md).",
};

export default tseslint.config(
  { ignores: ["dist", ".output", ".vinxi", ".oj-cache", "generated"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/quote-send.server", "**/quote-send.server.*"],
              message:
                "Only src/server/assistant/writes.server.ts may import the quote send module (see AGENTS.md).",
            },
            {
              group: ["**/wave-write.server", "**/wave-write.server.*"],
              message:
                "Only src/lib/owner/jobs.functions.ts may import the Wave write module (see AGENTS.md).",
            },
            {
              group: ["**/inbox-send.server", "**/inbox-send.server.*"],
              message:
                "Only src/lib/owner/inbox.functions.ts may import the reply send module (see AGENTS.md).",
            },
            {
              group: ["**/customer-sms.server", "**/customer-sms.server.*"],
              message:
                "Only the booking endpoint, src/lib/owner/requests.functions.ts and reminders.server.ts may import the customer text module (see AGENTS.md).",
            },
          ],
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  {
    // Owner app (/app) must stay isolated from the public booking endpoint.
    files: [
      "src/routes/app.tsx",
      "src/routes/app.*.tsx",
      "src/routes/app_.*.tsx",
      "src/server/owner/**",
      "src/lib/owner/**",
      "src/components/owner/**",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "server-only", message: "Use *.server.ts instead." }],
          patterns: [
            {
              group: [
                "**/send-booking-email",
                "**/send-booking-email.*",
                "**/booking-rules",
                "**/booking-rules.*",
              ],
              message: "The owner app must not import the public booking endpoint or its rules.",
            },
            {
              group: ["**/quote-send.server", "**/quote-send.server.*"],
              message:
                "Only src/server/assistant/writes.server.ts may import the quote send module (see AGENTS.md).",
            },
            {
              group: ["**/wave-write.server", "**/wave-write.server.*"],
              message:
                "Only src/lib/owner/jobs.functions.ts may import the Wave write module (see AGENTS.md).",
            },
            {
              group: ["**/inbox-send.server", "**/inbox-send.server.*"],
              message:
                "Only src/lib/owner/inbox.functions.ts may import the reply send module (see AGENTS.md).",
            },
            {
              group: ["**/customer-sms.server", "**/customer-sms.server.*"],
              message:
                "Only the booking endpoint, src/lib/owner/requests.functions.ts and reminders.server.ts may import the customer text module (see AGENTS.md).",
            },
          ],
        },
      ],
    },
  },
  {
    // The one permitted importer of the reply send module: the owner's Send tap.
    files: ["src/lib/owner/inbox.functions.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/send-booking-email",
                "**/send-booking-email.*",
                "**/booking-rules",
                "**/booking-rules.*",
                "**/quote-send.server",
                "**/quote-send.server.*",
                "**/wave-write.server",
                "**/wave-write.server.*",
                "**/customer-sms.server",
                "**/customer-sms.server.*",
              ],
              message:
                "The owner app must not import the booking endpoint, its rules, the quote send module or the customer text module.",
            },
          ],
        },
      ],
    },
  },
  {
    // The owner's Confirm / Reschedule / Decline taps: one of the three
    // permitted importers of the customer text module. Everything else the
    // owner app is barred from stays barred.
    files: ["src/lib/owner/requests.functions.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/send-booking-email",
                "**/send-booking-email.*",
                "**/booking-rules",
                "**/booking-rules.*",
                "**/quote-send.server",
                "**/quote-send.server.*",
                "**/wave-write.server",
                "**/wave-write.server.*",
                "**/inbox-send.server",
                "**/inbox-send.server.*",
              ],
              message:
                "The owner app must not import the booking endpoint, its rules or the other send modules.",
            },
          ],
        },
      ],
    },
  },
  {
    // The other two permitted importers of the customer text module.
    files: [
      "src/routes/api/public/send-booking-email.ts",
      "src/server/messaging/reminders.server.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/quote-send.server",
                "**/quote-send.server.*",
                "**/wave-write.server",
                "**/wave-write.server.*",
                "**/inbox-send.server",
                "**/inbox-send.server.*",
              ],
              message: "Only the customer text module may be imported here, no other send module.",
            },
          ],
        },
      ],
    },
  },
  {
    // The one permitted importer of the Wave write module: the owner's own
    // taps on a job. It may also text the customer about that job. Everything
    // else the owner app is barred from stays barred.
    files: ["src/lib/owner/jobs.functions.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/send-booking-email",
                "**/send-booking-email.*",
                "**/booking-rules",
                "**/booking-rules.*",
                "**/quote-send.server",
                "**/quote-send.server.*",
                "**/inbox-send.server",
                "**/inbox-send.server.*",
              ],
              message:
                "The owner app must not import the booking endpoint, its rules or the other send modules.",
            },
          ],
        },
      ],
    },
  },
  {
    // Wave's notices and the hourly watch only read Wave and write our own
    // records. They must never be able to change Wave or message anyone.
    files: ["src/server/wave/**", "src/routes/api/public/wave-notices.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/wave-write.server",
                "**/wave-write.server.*",
                "**/quote-send.server",
                "**/quote-send.server.*",
                "**/inbox-send.server",
                "**/inbox-send.server.*",
                "**/customer-sms.server",
                "**/customer-sms.server.*",
                "**/owner-nudge-send.server",
                "**/owner-nudge-send.server.*",
              ],
              message:
                "Wave notices may not reach any module that writes to Wave or sends a message.",
            },
          ],
        },
      ],
    },
  },
  eslintPluginPrettier,
  // The two CRM secrets never mix. The website form's belongs to the form's two
  // public endpoints alone (booking, and request-a-quote for work that can't be
  // put in a slot); the owner app's is read in crm-token.server.ts alone.
  // tests/owner-crm-token.test.ts holds the same rule without ESLint.
  {
    // The one permitted importer of the quote send module: the assistant's
    // confirm bridge, which runs it only after the owner's recorded yes.
    // Every other restriction still holds for it.
    files: ["src/server/assistant/writes.server.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "server-only", message: "Use *.server.ts instead." }],
          patterns: [
            {
              group: [
                "**/send-booking-email",
                "**/send-booking-email.*",
                "**/booking-rules",
                "**/booking-rules.*",
                "**/wave-write.server",
                "**/wave-write.server.*",
                "**/inbox-send.server",
                "**/inbox-send.server.*",
                "**/customer-sms.server",
                "**/customer-sms.server.*",
              ],
              message:
                "The assistant's send bridge may reach the send gate and the quote send module, and no other send, payment or booking path.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/routes/api/public/send-booking-email.ts",
      "src/routes/api/public/request-quote.ts",
      "src/server/owner/crm-token.server.ts",
    ],
    rules: { "no-restricted-syntax": ["error", bookingSecret, dashboardSecret, providerSend] },
  },
  {
    files: [
      "src/routes/api/public/send-booking-email.ts",
      "src/routes/api/public/request-quote.ts",
    ],
    rules: { "no-restricted-syntax": ["error", dashboardSecret, providerSend] },
  },
  {
    files: ["src/server/owner/crm-token.server.ts"],
    rules: { "no-restricted-syntax": ["error", bookingSecret, providerSend] },
  },
  {
    // The send gate itself: the one file that may name a message provider.
    files: ["src/server/outbound/send-gate.server.ts"],
    rules: { "no-restricted-syntax": ["error", bookingSecret, dashboardSecret] },
  },
);
