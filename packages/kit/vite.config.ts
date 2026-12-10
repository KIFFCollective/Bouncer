import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: { entry: ["src/index.ts", "src/usage.ts"], dts: true },
  fmt: { ignorePatterns: ["dist/**"] },
  // `vp check` type-checks .ts files only when both options are on.
  lint: { options: { typeAware: true, typeCheck: true } },
  test: { include: ["test/**/*.test.ts"] },
});
