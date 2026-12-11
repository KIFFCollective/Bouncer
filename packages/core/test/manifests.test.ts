import { describe, expect, it } from "vite-plus/test";
import {
  BOUNCER_APP,
  buildVocabulary,
  MANIFEST_ROLES,
  ManifestError,
  type ManifestInput,
  type PermissionManifest,
  parseManifest,
  RESERVED_RESOURCES,
} from "../src/index.ts";

// Bouncer's own manifest, as apps/auth-server/permissions/bouncer.json has it.
const bouncerValue = {
  app: "bouncer",
  name: "Bouncer",
  resources: {
    billing: {
      description: "Plans and balances of an organization.",
      actions: {
        read: "See the organization's plan and balances.",
        manage: "Assign plans and adjust credits.",
      },
    },
    usage: {
      description: "Writing metered usage to the billing server.",
      actions: { write: "Record usage for an organization. Machine clients only." },
    },
  },
  roles: { owner: ["billing:read", "billing:manage"], admin: ["billing:read", "billing:manage"] },
};

const demoValue = {
  app: "demo",
  name: "Demo app",
  resources: {
    demo: {
      description: "The example app that proves the kit.",
      actions: {
        read: "See the demo page.",
        write: "Post to the demo route.",
      },
    },
  },
  roles: {
    owner: ["demo:read", "demo:write"],
    admin: ["demo:read", "demo:write"],
    member: ["demo:read"],
  },
};

// Paparazzi's manifest, as PR 17's textures permissions became it.
const paparazziValue = {
  $schema: "https://unpkg.com/@kiffcollective/bouncer-core/manifest.schema.json",
  app: "paparazzi",
  name: "Paparazzi",
  resources: {
    textures: {
      description: "Texture conversion.",
      actions: {
        read: "See formats, your jobs and their results.",
        convert: "Upload textures and start conversion jobs.",
      },
    },
  },
  roles: {
    owner: ["textures:read", "textures:convert"],
    admin: ["textures:read", "textures:convert"],
    member: ["textures:read", "textures:convert"],
  },
};

function parsed(value: object, source = "test.json"): PermissionManifest {
  return parseManifest(value, source);
}

function merge(bouncer: object, apps: readonly object[]): ReturnType<typeof buildVocabulary> {
  return buildVocabulary(
    { source: "bouncer.json", manifest: parsed(bouncer, "bouncer.json") },
    apps.map((value, index) => ({ source: `app-${index}.json`, manifest: parsed(value) })),
  );
}

describe("parseManifest", () => {
  it("parses a product manifest, including $schema", () => {
    expect(parsed(paparazziValue)).toEqual({
      app: "paparazzi",
      name: "Paparazzi",
      resources: {
        textures: {
          description: "Texture conversion.",
          actions: {
            read: "See formats, your jobs and their results.",
            convert: "Upload textures and start conversion jobs.",
          },
        },
      },
      roles: {
        owner: ["textures:read", "textures:convert"],
        admin: ["textures:read", "textures:convert"],
        member: ["textures:read", "textures:convert"],
      },
    });
  });

  it("names the file in every error", () => {
    expect(() => parseManifest({}, "paparazzi.json")).toThrow(
      /^paparazzi\.json: "app" must be a lowercase slug/,
    );
  });

  it("rejects values that are not objects", () => {
    for (const value of [null, 7, "paparazzi", [], [{ app: "x" }]]) {
      expect(() => parseManifest(value, "test.json")).toThrow(ManifestError);
    }
  });

  it("rejects unknown fields, at the top and inside a resource", () => {
    expect(() => parseManifest({ ...demoValue, extra: true }, "test.json")).toThrow(
      /unknown field "extra"/,
    );
    expect(() =>
      parseManifest(
        {
          ...demoValue,
          resources: { ...demoValue.resources, demo: { ...demoValue.resources.demo, extra: true } },
        },
        "test.json",
      ),
    ).toThrow(/unknown field "extra"/);
  });

  it("rejects a $schema that is not a string", () => {
    expect(() => parseManifest({ ...demoValue, $schema: 7 }, "test.json")).toThrow(
      /"\$schema" must be a string/,
    );
  });

  it("rejects a bad app id or empty name", () => {
    expect(() => parseManifest({ ...demoValue, app: "Demo App" }, "test.json")).toThrow(
      /"app" must be a lowercase slug/,
    );
    expect(() => parseManifest({ ...demoValue, name: " " }, "test.json")).toThrow(
      /"name" must be a non-empty string/,
    );
  });

  it("rejects bad resource and action names, and empty or missing descriptions", () => {
    expect(() =>
      parseManifest(
        { ...demoValue, resources: { "Demo App": demoValue.resources.demo } },
        "test.json",
      ),
    ).toThrow(/resource name "Demo App" must be a lowercase slug/);
    expect(() =>
      parseManifest(
        {
          ...demoValue,
          resources: { demo: { ...demoValue.resources.demo, actions: { "run now": "x" } } },
        },
        "test.json",
      ),
    ).toThrow(/action "run now" must be a lowercase slug/);
    expect(() =>
      parseManifest(
        { ...demoValue, resources: { demo: { ...demoValue.resources.demo, description: "" } } },
        "test.json",
      ),
    ).toThrow(/resource "demo" needs a non-empty description/);
    expect(() =>
      parseManifest(
        {
          ...demoValue,
          resources: { demo: { ...demoValue.resources.demo, actions: { read: " " } } },
        },
        "test.json",
      ),
    ).toThrow(/description of "demo:read" must be a non-empty string/);
  });

  it("rejects a manifest with no resources, or a resource with no actions", () => {
    expect(() => parseManifest({ ...demoValue, resources: {} }, "test.json")).toThrow(
      /at least one resource/,
    );
    expect(() =>
      parseManifest(
        { ...demoValue, resources: { demo: { description: "x", actions: {} } } },
        "test.json",
      ),
    ).toThrow(/at least one action/);
  });

  it("rejects an unknown role, malformed grants, and grants outside the manifest", () => {
    expect(() =>
      parseManifest({ ...demoValue, roles: { ...demoValue.roles, superuser: [] } }, "test.json"),
    ).toThrow(/got "superuser"/);
    expect(() =>
      parseManifest({ ...demoValue, roles: { ...demoValue.roles, member: ["demo"] } }, "test.json"),
    ).toThrow(/malformed permission "demo"/);
    // Only permissions the manifest itself declares; redefining another app's is not
    // a manifest's to grant.
    expect(() =>
      parseManifest(
        { ...demoValue, roles: { ...demoValue.roles, member: ["billing:read"] } },
        "test.json",
      ),
    ).toThrow(/does not declare/);
    expect(() =>
      parseManifest(
        { ...demoValue, roles: { ...demoValue.roles, member: ["demo:delete"] } },
        "test.json",
      ),
    ).toThrow(/does not declare/);
  });

  it("rejects a resource named like a JavaScript prototype key", () => {
    // "constructor" passes the slug check and would later crash the statements shape
    // (`toStatements` finds `Object.prototype.constructor`); the validator names the
    // file instead of failing at load.
    expect(() =>
      parseManifest(
        {
          ...demoValue,
          resources: { ...demoValue.resources, constructor: demoValue.resources.demo },
        },
        "test.json",
      ),
    ).toThrow(/resource name "constructor" is a JavaScript prototype key/);
  });

  it("keeps MANIFEST_ROLES to Bouncer's organization roles", () => {
    expect(MANIFEST_ROLES).toEqual(["owner", "admin", "member"]);
  });
});

describe("buildVocabulary", () => {
  it("merges Bouncer's manifest with the accepted apps", () => {
    const vocabulary = merge(bouncerValue, [demoValue, paparazziValue]);
    expect(vocabulary.catalog).toEqual({
      billing: ["read", "manage"],
      usage: ["write"],
      demo: ["read", "write"],
      textures: ["read", "convert"],
    });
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
    expect(vocabulary.descriptions["textures:convert"]).toBe(
      "Upload textures and start conversion jobs.",
    );
  });

  it("refuses a first manifest that is not Bouncer's own", () => {
    const inputs: ManifestInput[] = [
      { source: "demo.json", manifest: parsed(demoValue, "demo.json") },
    ];
    expect(() => buildVocabulary(inputs[0]!, [])).toThrow(
      /the built-in manifest must declare app "bouncer"/,
    );
  });

  it("refuses an app that claims Bouncer's app id", () => {
    expect(() => merge(bouncerValue, [{ ...demoValue, app: BOUNCER_APP }])).toThrow(
      /only the built-in manifest may declare app bouncer/,
    );
  });

  it("refuses an app that redeclares a core resource", () => {
    expect(() =>
      merge(bouncerValue, [
        { ...demoValue, resources: { ...demoValue.resources, billing: demoValue.resources.demo } },
      ]),
    ).toThrow(/resource "billing" is already declared by app "bouncer"/);
  });

  it("refuses two apps that declare the same resource", () => {
    expect(() =>
      merge(bouncerValue, [
        demoValue,
        {
          ...paparazziValue,
          resources: { ...paparazziValue.resources, demo: paparazziValue.resources.textures },
        },
      ]),
    ).toThrow(/resource "demo" is already declared by app "demo"/);
  });

  it("refuses two apps with the same app id", () => {
    expect(() => merge(bouncerValue, [demoValue, { ...paparazziValue, app: "demo" }])).toThrow(
      /two manifests declare app "demo"/,
    );
  });

  it("refuses the resources Better Auth's organization statements already use", () => {
    for (const resource of RESERVED_RESOURCES) {
      expect(() =>
        merge(bouncerValue, [
          {
            ...demoValue,
            resources: { ...demoValue.resources, [resource]: demoValue.resources.demo },
          },
        ]),
      ).toThrow(new RegExp(`resource "${resource}" is reserved`));
    }
  });

  it("unions grants to one role across manifests", () => {
    const vocabulary = merge(bouncerValue, [demoValue, paparazziValue]);
    expect(vocabulary.rolePermissions.member).toEqual([
      "demo:read",
      "textures:convert",
      "textures:read",
    ]);
  });
});
