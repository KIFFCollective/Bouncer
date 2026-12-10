// Meters and plans. A deployer edits this file, like the permission catalog in `core`.
// Plans are code rather than rows (a simplicity tradeoff, DECISIONS): changing one is a
// reviewed deploy, and there is no plan editor to secure.
//
// The `demo.*` meters are what scripts/smoke-u1.ts uses.

import type { MeterKind } from "@kiffcollective/bouncer-core";

export interface Catalog {
  /**
   * Meter name to kind. A meter has one kind in every plan. Name it `<app>.<what>`: the
   * first part is the app that owns it, and only that app's clients may use it.
   */
  readonly meters: Readonly<Record<string, MeterKind>>;
  readonly plans: Readonly<
    Record<
      string,
      {
        readonly name: string;
        /**
         * The cap, or the credits granted each calendar month (UTC). Null means no cap and
         * is for `metered` meters only.
         */
        readonly allowances: Readonly<Record<string, number | null>>;
      }
    >
  >;
}

export const catalog: Catalog = {
  meters: {
    "demo.exports": "counter",
    "demo.credits": "credits",
    "demo.storage_bytes": "gauge",
    "demo.calls": "metered",
  },
  plans: {
    free: {
      name: "Free",
      allowances: { "demo.exports": 3, "demo.credits": 100, "demo.storage_bytes": 1_000_000 },
    },
    internal: {
      name: "Internal",
      allowances: {
        "demo.exports": 1000,
        "demo.credits": 100_000,
        "demo.storage_bytes": 10_000_000_000,
        "demo.calls": null,
      },
    },
  },
};
