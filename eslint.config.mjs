import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  {
    // The Next.js application lives in apps/frontend and uses the App Router
    // (src/app). Point the Next.js ESLint plugin at that app root so rules like
    // `no-html-link-for-pages` resolve the App Router directory instead of
    // looking for a Pages Router at the repository root.
    settings: {
      next: {
        rootDir: "apps/frontend",
      },
    },
  },
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".venv/**",
    "ml-service/**",
    "node_modules/**",
    "apps/**",
    // Agent tooling: skill helper scripts are standalone Node CJS utilities,
    // not application source.
    ".agents/**",
    // Local QA scratch space (gitignored, not part of the repository).
    "tmp/**",
  ]),
]);

export default eslintConfig;
