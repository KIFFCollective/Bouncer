// The permission vocabularies this deployment accepts (D49, PR 18): each product keeps a
// manifest in its own repo, and a reviewed PR copies it into permissions/. The files are
// imported, not read, so they are bundled at build time and the Worker needs no file
// system. Accepting a product means copying its file below and listing it: no core or kit
// release, no new dependency. A copied file that is not listed is inert, and the test that
// loads this folder flags it.
//
// Validation is strict and fail closed: an unknown field, a clash, a grant outside a
// manifest's own resources or a bad name stops the server rather than silently changing
// what it grants. The tradeoff is availability: a bad manifest takes auth down. CI runs
// the loader test on every change, so a bad file fails before it can deploy.

import {
  buildVocabulary,
  ManifestError,
  type ManifestInput,
  parseManifest,
  type PermissionManifest,
  type Vocabulary,
} from "@kiffcollective/bouncer-core";
import bouncer from "../permissions/bouncer.json" with { type: "json" };
import demo from "../permissions/demo.json" with { type: "json" };
import paparazzi from "../permissions/paparazzi.json" with { type: "json" };

/** One accepted manifest: its file name (for error messages) and its parsed JSON. */
export interface ManifestEntry {
  readonly source: string;
  readonly value: unknown;
}

/**
 * Every file in permissions/, in load order. Bouncer's own manifest comes first: it
 * declares the core resources (`billing`, `usage`), which no product manifest may redeclare.
 */
export const PERMISSION_MANIFESTS: readonly ManifestEntry[] = [
  { source: "bouncer.json", value: bouncer },
  { source: "demo.json", value: demo },
  { source: "paparazzi.json", value: paparazzi },
];

/** Every accepted manifest, parsed; `manifests[0]` is Bouncer's own. */
export interface LoadedPermissions {
  readonly vocabulary: Vocabulary;
  readonly manifests: readonly PermissionManifest[];
}

/**
 * Parses and merges every entry. The first entry must be Bouncer's own manifest. Throws
 * `ManifestError` on any problem, naming the file, so the auth server fails closed.
 */
export function loadVocabulary(entries: readonly ManifestEntry[]): LoadedPermissions {
  if (entries.length === 0 || entries[0] === undefined) {
    throw new ManifestError("permissions/", "no manifest is loaded");
  }
  const parsed: ManifestInput[] = entries.map((entry) => ({
    source: entry.source,
    manifest: parseManifest(entry.value, entry.source),
  }));
  const vocabulary = buildVocabulary(parsed[0]!, parsed.slice(1));
  return { vocabulary, manifests: parsed.map((entry) => entry.manifest) };
}

const loaded = loadVocabulary(PERMISSION_MANIFESTS);

/** This deployment's merged permission vocabulary: catalog, role map and descriptions. */
export const vocabulary: Vocabulary = loaded.vocabulary;

/** The parsed manifests, Bouncer's own first. */
export const manifests: readonly PermissionManifest[] = loaded.manifests;

/**
 * The manifest of the app with this id, or null. `AUTH_OAUTH_RESOURCES` entries that name
 * an app id are checked against this (oauth-config.ts).
 */
export function manifestFor(app: string): PermissionManifest | null {
  return manifests.find((manifest) => manifest.app === app) ?? null;
}
