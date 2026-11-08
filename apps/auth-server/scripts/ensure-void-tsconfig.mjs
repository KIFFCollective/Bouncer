// Works around a Void 1.4.0 ordering bug (docs/ISSUES.md): `void prepare` loads auth.ts,
// which reads tsconfig.json, before it writes `.void/tsconfig.json`, the file tsconfig.json
// extends. On a clean checkout (CI) that file does not exist yet and prepare fails. Writing
// an empty placeholder lets prepare continue; it replaces the file with the real one.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

const path = new URL("../.void/tsconfig.json", import.meta.url);
if (!existsSync(path)) {
  mkdirSync(new URL("../.void/", import.meta.url), { recursive: true });
  writeFileSync(path, "{}\n");
}
