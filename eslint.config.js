import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

// ADR-024: the OIDC library keeps its user in sessionStorage; nothing of ours may reach localStorage.
const sessionOnly = "Tokens and sessions live in sessionStorage or memory only.";

// Tests parse JSON bodies and stub libraries, which the type-aware "unsafe" rules would flag everywhere.
const looseInTests = ["assignment", "member-access", "argument", "call", "return"].map((rule) => `@typescript-eslint/no-unsafe-${rule}`);

const off = (rules) => Object.fromEntries(rules.map((rule) => [rule, "off"]));

export default defineConfig(
  { ignores: ["dist/", "coverage/", "reports/", "node_modules/", "helm/"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked, reactHooks.configs.flat.recommended],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", ignoreRestSiblings: true }],
      "no-restricted-globals": ["error", { name: "localStorage", message: sessionOnly }],
      "no-restricted-properties": ["error", { object: "window", property: "localStorage", message: sessionOnly }],
    },
  },
  {
    files: ["**/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    // A test reads localStorage to prove nothing lands there.
    files: ["tests/**/*.{ts,tsx}"],
    rules: off([...looseInTests, "@typescript-eslint/no-explicit-any", "no-restricted-globals", "no-restricted-properties"]),
  },
);
