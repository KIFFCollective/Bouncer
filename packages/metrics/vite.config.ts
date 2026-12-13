import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: { entry: ["src/index.ts"], dts: true },
  fmt: { ignorePatterns: ["dist/**"] },
  // `vp check` type-checks .ts files only when both options are on.
  lint: { options: { typeAware: true, typeCheck: true } },
  // The setup file blocks the network for every test in the package.
  test: { include: ["test/**/*.test.ts"], setupFiles: ["test/block-network.ts"] },
});
