import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";
import { voidSvelte } from "@void/svelte/plugin";

// Loading the Void plugins under Vitest starts a second dev server and fails.
const isUnitTest = process.env.VITEST === "true";

// Each Void dev server needs its own Worker debugger port (see apps/demo-app/vite.config.ts
// and docs/ISSUES.md). 9241 to 9243 are taken by the other apps.
process.env.VOID_INSPECTOR_PORT ??= "9244";

export default defineConfig({
  plugins: isUnitTest ? [] : [voidPlugin(), voidSvelte()],
  // Fixed port, away from the other apps (5180 to 5183).
  server: { port: 5184, strictPort: true },
  fmt: { ignorePatterns: ["dist/**"] },
  // `vp check` type-checks .ts files only when both options are on.
  lint: { options: { typeAware: true, typeCheck: true } },
  test: { include: ["test/**/*.test.ts"] },
});
