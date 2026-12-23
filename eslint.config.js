import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "phase-0/**",
      ".local/**",
      "dist/**",
      "graphify-out/**",
      "coverage/**",
    ],
  },
  ...tseslint.configs.recommended,
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
);
