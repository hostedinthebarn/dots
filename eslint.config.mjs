// ESLint flat config. `npm run lint` runs the typecheck, then this with zero warnings allowed.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["public/**", "coverage/**", "test-results/**", "playwright-report/**", "node_modules/**", ".wrangler/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
    },
  },
  { files: ["src/**/*.ts"], languageOptions: { globals: globals.browser } },
  { files: ["scripts/**/*.mjs", "*.config.{ts,mjs}"], languageOptions: { globals: globals.node } },
  { files: ["e2e/**/*.ts", "test/**/*.ts"], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
);
