import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";
import { voidSvelte } from "@void/svelte/plugin";

// Loading the Void plugins under Vitest starts a second dev server and fails.
const isUnitTest = process.env.VITEST === "true";

// Both apps run side by side in dev and CI (SPEC D11), so each needs its own Worker
// debugger port; otherwise both race for 9229/9230 and one crashes. VOID_INSPECTOR_PORT is
// an undocumented Void 1.4.0 internal (see docs/ISSUES.md). Recheck on every Void upgrade.
process.env.VOID_INSPECTOR_PORT ??= "9240";

export default defineConfig({
  plugins: isUnitTest ? [] : [voidPlugin(), voidSvelte()],
  // Fixed ports, away from the common 5173 default, so the two apps never collide.
  server: { port: 5180, strictPort: true },
  // Without this, the first page `vp dev` serves after an install can be an error.
  environments: {
    client: { optimizeDeps: { include: ["@kiffcollective/ui"] } },
    void_worker: { optimizeDeps: { include: ["@kiffcollective/ui"] } },
  },
  fmt: { ignorePatterns: ["db/migrations/**", "dist/**"] },
  // `vp check` type-checks .ts files only when both options are on.
  lint: { options: { typeAware: true, typeCheck: true } },
  test: { include: ["test/**/*.test.ts"] },
});
