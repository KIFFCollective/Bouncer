import { resolveConfig, type KitConfig, type ResolvedKitConfig } from "./config.ts";

/** One app's view of the auth server. M0: configuration only; `verify()` arrives in M2. */
export interface Kit {
  readonly config: ResolvedKitConfig;
}

export function createKit(config: KitConfig): Kit {
  return { config: resolveConfig(config) };
}
