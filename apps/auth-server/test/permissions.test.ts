import { readdir } from "node:fs/promises";
import { describe, expect, it } from "vite-plus/test";
import { defaultStatements } from "better-auth/plugins/organization/access";
import {
  ManifestError,
  permissionsForRoles,
  RESERVED_RESOURCES,
} from "@kiffcollective/bouncer-core";
import { AuthSettingsError, readAuthSettings } from "../server/auth-settings.ts";
import { OIDC_SCOPES, oauthProviderOptions, oauthResourceInputs } from "../server/oauth-config.ts";
import {
  type ManifestEntry,
  loadVocabulary,
  manifests,
  PERMISSION_MANIFESTS,
  vocabulary,
} from "../server/permissions.ts";

// Every file in permissions/ must load and merge cleanly: this is the fail-closed test that
// stops a bad manifest before it can deploy (D49). The imports above already validated the
// real files at module load, so reaching here means the deployment's manifests are good.

const bouncer = {
  app: "bouncer",
  name: "Bouncer",
  resources: {
    billing: {
      description: "Plans and balances.",
      actions: { read: "See the plan.", manage: "Assign plans." },
    },
    usage: {
      description: "Usage writes.",
      actions: { write: "Record usage. Machine clients only." },
    },
  },
  roles: { owner: ["billing:read", "billing:manage"], admin: ["billing:read"] },
};

describe("the deployment's manifests", () => {
  it("loads every file in permissions/, and only those", async () => {
    const folder = new URL("../permissions/", import.meta.url);
    const files = (await readdir(folder)).sort();
    expect(files).toEqual(PERMISSION_MANIFESTS.map((entry) => entry.source));
  });

  it("merges to the vocabulary Bouncer had before manifests, plus Paparazzi's example", () => {
    // The anchor for "existing keys and tokens behave as before": the merged catalog and
    // role map are what main had, with PR 17's textures arriving as paparazzi.json.
    expect(vocabulary.permissions).toEqual([
      "billing:manage",
      "billing:read",
      "demo:read",
      "demo:write",
      "textures:convert",
      "textures:read",
      "usage:write",
    ]);
    expect(vocabulary.rolePermissions).toEqual({
      owner: [
        "billing:manage",
        "billing:read",
        "demo:read",
        "demo:write",
        "textures:convert",
        "textures:read",
      ],
      admin: [
        "billing:manage",
        "billing:read",
        "demo:read",
        "demo:write",
        "textures:convert",
        "textures:read",
      ],
      member: ["demo:read", "textures:convert", "textures:read"],
    });
  });

  it("keeps usage:write out of every role, so only a machine client can hold it", () => {
    expect(permissionsForRoles(vocabulary, ["owner", "admin", "member"])).not.toContain(
      "usage:write",
    );
  });

  it("describes every permission and resource, for the consent and keys pages", () => {
    for (const permission of vocabulary.permissions) {
      expect(vocabulary.descriptions[permission]).toMatch(/./);
    }
    for (const resource of Object.keys(vocabulary.catalog)) {
      expect(vocabulary.resourceDescriptions[resource]).toMatch(/./);
    }
  });

  it("lists Bouncer's own manifest first", () => {
    expect(manifests[0]?.app).toBe("bouncer");
    expect(manifests.map((manifest) => manifest.app)).toEqual(["bouncer", "demo", "paparazzi"]);
  });
});

describe("loadVocabulary fails closed", () => {
  it("refuses to load no manifests at all", () => {
    expect(() => loadVocabulary([])).toThrow(ManifestError);
  });

  it("names the file when a manifest is broken", () => {
    const entries: readonly ManifestEntry[] = [
      { source: "bouncer.json", value: bouncer },
      { source: "broken.json", value: { ...bouncer, app: "broken", extra: true } },
    ];
    expect(() => loadVocabulary(entries)).toThrow(/broken\.json: unknown field "extra"/);
  });

  it("names the offending file when an app redeclares a core resource", () => {
    const entries: readonly ManifestEntry[] = [
      { source: "bouncer.json", value: bouncer },
      {
        source: "one.json",
        value: {
          app: "one",
          name: "One",
          resources: {
            files: { description: "Files.", actions: { read: "See files." } },
          },
          roles: {},
        },
      },
      { source: "two.json", value: { ...bouncer, app: "two" } },
    ];
    expect(() => loadVocabulary(entries)).toThrow(
      /two\.json: resource "billing" is already declared by app "bouncer"/,
    );
  });

  it("refuses a first file that is not Bouncer's own manifest", () => {
    const entries: readonly ManifestEntry[] = [
      { source: "demo.json", value: { ...bouncer, app: "demo" } },
    ];
    expect(() => loadVocabulary(entries)).toThrow(
      /demo\.json: the built-in manifest must declare app "bouncer"/,
    );
  });
});

describe("oauthResourceInputs", () => {
  it("keeps bare origins as plain audiences, with no scope allowlist", () => {
    const settings = readAuthSettings({
      AUTH_OAUTH_RESOURCES: "https://demo.example.com,http://localhost:5181",
    });
    expect(oauthResourceInputs(settings)).toEqual([
      "https://demo.example.com",
      "http://localhost:5181",
    ]);
  });

  it("gives an app-named audience that app's scopes plus the OIDC scopes", () => {
    const settings = readAuthSettings({
      AUTH_OAUTH_RESOURCES: "demo=https://demo.example.com,paparazzi=https://textures.example.com",
    });
    expect(oauthResourceInputs(settings)).toEqual([
      {
        identifier: "https://demo.example.com",
        allowedScopes: [...OIDC_SCOPES, "demo:read", "demo:write"],
      },
      {
        identifier: "https://textures.example.com",
        allowedScopes: [...OIDC_SCOPES, "textures:convert", "textures:read"],
      },
    ]);
  });

  it("refuses an app id no manifest declares", () => {
    const settings = readAuthSettings({ AUTH_OAUTH_RESOURCES: "nope=https://demo.example.com" });
    expect(() => oauthResourceInputs(settings)).toThrow(AuthSettingsError);
    expect(() => oauthResourceInputs(settings)).toThrow(/no manifest in permissions\/ declares it/);
  });
});

describe("oauthProviderOptions", () => {
  it("re-seeds audience rows with merge, so switching an entry to appid= applies", () => {
    // insertOnly (the plugin's default) left an existing row's null allowlist in place,
    // so a deployment that switched an audience to appid= narrowed nothing. Merge
    // updates only the fields an entry names (checked in the installed 1.7.29's
    // buildSeedUpdate): bare-origin entries stay plain strings, so their rows and any
    // admin edits keep untouched; appid= entries keep allowedScopes in step with the
    // manifests.
    const settings = readAuthSettings({
      AUTH_OAUTH_RESOURCES: "demo=https://demo.example.com,http://localhost:5182",
    });
    const options = oauthProviderOptions(settings);
    expect(options.resourceSeedMode).toBe("merge");
    expect(options.resources).toEqual(oauthResourceInputs(settings));
    expect(options.resources).toContain("http://localhost:5182");
  });
});

describe("RESERVED_RESOURCES", () => {
  it("covers every statement Better Auth's organization plugin declares", () => {
    // RESERVED_RESOURCES is hard-coded, and access-control.ts spreads the vocabulary's
    // catalog last: a Better Auth upgrade that adds a statement must add it here too, or
    // a manifest could shadow it.
    for (const statement of Object.keys(defaultStatements)) {
      expect(RESERVED_RESOURCES).toContain(statement);
    }
  });
});
