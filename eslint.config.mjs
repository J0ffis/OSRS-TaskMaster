// The code check: npm run lint. Rules that point at a likely mistake (a name that doesn't exist, code that
// can't run, a check that is always true), not at taste or layout. The plugin's Java isn't covered.

import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["**/build/", "**/.wrangler/", "test-results/", "server/", ".claude/"] },
  js.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "array-callback-return": "error",
      eqeqeq: ["error", "always", { null: "ignore" }], // == null is meant: null or undefined
      "no-self-compare": "error",
      "no-template-curly-in-string": "error",
      "no-unmodified-loop-condition": "error",
      "no-unreachable-loop": "error",
      "no-unused-vars": ["error", { ignoreRestSiblings: true }], // { id, ...rest } is how one part is left out
      "no-use-before-define": ["error", { functions: false, classes: false, variables: false }],
    },
  },
  // Each part knows only the names that exist where it runs.
  { files: ["web/**"], languageOptions: { globals: globals.browser } },
  { files: ["sync/src/**"], languageOptions: { globals: globals.serviceworker } },
  { files: ["tests/**", "scripts/**", "sync/{scripts,test}/**", "tools/**"], languageOptions: { globals: globals.nodeBuiltin } },
  { files: ["tests/browser/**"], languageOptions: { globals: { ...globals.nodeBuiltin, ...globals.browser } } },
];
