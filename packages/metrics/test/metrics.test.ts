import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import manifest from "../package.json" with { type: "json" };
import {
  type Catalog,
  createMetrics,
  defineCatalog,
  type MetricEvent,
  noopSink,
} from "../src/index.ts";

const catalog = defineCatalog({
  job_finished: { props: ["status", "format", "cached"], value: "duration_ms" },
  upload_completed: {},
});

const event: MetricEvent = {
  name: "job_finished",
  props: { status: "ok", format: "png", cached: false },
  value: 12,
};

const dataset = () => ({ writeDataPoint: vi.fn() });

const on = (METRICS = dataset(), options = {}) => ({
  METRICS,
  sink: createMetrics({ KIFF_METRICS: "analytics-engine", METRICS }, catalog, options),
});

const log = () => vi.spyOn(console, "log").mockImplementation(() => {});

afterEach(() => {
  vi.restoreAllMocks();
});

const withCatalog = (catalog: unknown) => {
  const METRICS = dataset();
  const env = { KIFF_METRICS: "analytics-engine", METRICS };
  return { METRICS, sink: createMetrics(env, catalog as Catalog) };
};

describe("off", () => {
  it.each([{}, { KIFF_METRICS: "" }, { KIFF_METRICS: "off" }])(
    "is the no-op for %o",
    async (env) => {
      const sink = createMetrics(env, catalog);
      expect(sink).toBe(noopSink);
      expect(sink.enabled).toBe(false);
      sink.record(event);
      await sink.flush();
    },
  );

  it("writes nothing with the binding alone", () => {
    const METRICS = dataset();
    createMetrics({ METRICS }, catalog).record(event);
    expect(METRICS.writeDataPoint).not.toHaveBeenCalled();
  });

  it("is the no-op when consent is denied", () => {
    const { METRICS, sink } = on(dataset(), { consent: "denied" });
    expect(sink).toBe(noopSink);
    sink.record(event);
    expect(METRICS.writeDataPoint).not.toHaveBeenCalled();
  });

  it.each(["denied", "Denied", "DENIED", " denied", "no", "", true, false, 0, null, {}])(
    "records nothing for the consent value %o",
    (consent) => {
      const { METRICS, sink } = on(dataset(), { consent });
      expect(sink.enabled).toBe(false);
      sink.record(event);
      expect(METRICS.writeDataPoint).not.toHaveBeenCalled();
    },
  );

  it.each(["granted", "unknown", undefined])("records for the consent value %o", (consent) => {
    const { METRICS, sink } = on(dataset(), { consent });
    sink.record(event);
    expect(METRICS.writeDataPoint).toHaveBeenCalledOnce();
  });

  it("ignores a bad catalog", () => {
    const bad = defineCatalog({ e: { props: ["user_id"] } });
    expect(createMetrics({}, bad)).toBe(noopSink);
  });

  it.each([
    ["no binding", { KIFF_METRICS: "analytics-engine" }],
    ["a binding that is a string", { KIFF_METRICS: "analytics-engine", METRICS: "events" }],
    ["a null binding", { KIFF_METRICS: "analytics-engine", METRICS: null }],
    ["an unknown provider", { KIFF_METRICS: "secret-looking-value" }],
    ["a provider not built yet", { KIFF_METRICS: "plausible" }],
    ["a provider of the wrong type", { KIFF_METRICS: true }],
  ])("is disabled and says why with %s", async (_, env) => {
    const printed = log();
    const sink = createMetrics(env, catalog);
    expect(sink.enabled).toBe(false);
    expect(sink.problem).toBeTruthy();
    expect(sink.problem).not.toContain("secret-looking-value");
    sink.record(event);
    await sink.flush();
    expect(printed).not.toHaveBeenCalled();
  });

  it("still holds events to the catalog in strict mode", () => {
    const sink = createMetrics({}, catalog, { strict: true });
    expect(sink.enabled).toBe(false);
    expect(() => sink.record(event)).not.toThrow();
    expect(() => sink.record({ name: "nope" })).toThrow("not in the catalog");
  });
});

describe("analytics-engine", () => {
  it("writes the name as index, props in catalog order and the value", async () => {
    const { METRICS, sink } = on();
    expect(sink.enabled).toBe(true);
    expect(sink.problem).toBeUndefined();
    sink.record(event);
    await sink.flush();
    expect(METRICS.writeDataPoint).toHaveBeenCalledExactlyOnceWith({
      indexes: ["job_finished"],
      blobs: ["ok", "png", "false"],
      doubles: [12],
    });
  });

  it("keeps the column of a prop that was not sent", () => {
    const { METRICS, sink } = on();
    sink.record({ name: "job_finished", props: { format: "png" } });
    expect(METRICS.writeDataPoint).toHaveBeenCalledWith({
      indexes: ["job_finished"],
      blobs: ["", "png", ""],
      doubles: [],
    });
  });

  it("does not throw on an event that is not an object", () => {
    expect(() => on().sink.record(null as unknown as MetricEvent)).not.toThrow();
  });

  it("does not throw when the binding does", () => {
    const METRICS = dataset();
    METRICS.writeDataPoint.mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => on(METRICS).sink.record(event)).not.toThrow();
  });
});

describe("console", () => {
  it("prints only what the catalog allows", () => {
    const printed = log();
    const sink = createMetrics({ KIFF_METRICS: "console" }, catalog);
    sink.record({ name: "job_finished", props: { status: "ok", note: "private" } });
    expect(sink.enabled).toBe(true);
    expect(printed).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ metric: "job_finished", props: { status: "ok" } }),
    );
  });
});

const outside: [string, MetricEvent][] = [
  ["an undeclared event", { name: "nope" }],
  ["a name from Object.prototype", { name: "toString" }],
  ["an undeclared prop", { name: "job_finished", props: { user: "a" } }],
  ["a value the event does not take", { name: "upload_completed", value: 1 }],
  ["a value that is not finite", { name: "job_finished", value: Number.NaN }],
  ["a long string", { name: "job_finished", props: { status: "x".repeat(97) } }],
  ["an object", { name: "job_finished", props: { status: {} as string } }],
];

describe("catalog rules", () => {
  it.each(outside)("throws in strict mode on %s", (_, bad) => {
    const { METRICS, sink } = on(dataset(), { strict: true });
    expect(() => sink.record(bad)).toThrow(/^metrics: /);
    expect(METRICS.writeDataPoint).not.toHaveBeenCalled();
  });

  it.each(outside)("drops it in production on %s", (_, bad) => {
    const { METRICS, sink } = on();
    expect(() => sink.record(bad)).not.toThrow();
    const written = JSON.stringify(METRICS.writeDataPoint.mock.calls);
    for (const leaked of ['"a"', "xxx", "null", "[object"]) {
      expect(written).not.toContain(leaked);
    }
  });

  it("drops an undeclared event entirely", () => {
    const { METRICS, sink } = on();
    sink.record({ name: "nope" });
    expect(METRICS.writeDataPoint).not.toHaveBeenCalled();
  });

  it("keeps the event and drops the bad parts", () => {
    const { METRICS, sink } = on();
    sink.record({ name: "upload_completed", props: { via: "mcp" }, value: 1 });
    expect(METRICS.writeDataPoint).toHaveBeenCalledWith({
      indexes: ["upload_completed"],
      blobs: [],
      doubles: [],
    });
  });

  // Raw objects, not `defineCatalog`: the rules hold however the catalog was built.
  const refused = [
    "orgId",
    "org_id",
    "user-id",
    "user.id",
    "userid",
    "userEmail",
    "emailAddress",
    "username",
    "accountId",
    "sessionId",
    "principalId",
    "remoteIp",
    "clientIP",
    "ip",
    "IPAddress",
    "ledgerKey",
    "idempotency_key",
    "mail",
    "job_ids",
    "requestUUID",
  ];
  const badCatalogs: [string, Catalog][] = [
    ...refused.map((name): [string, Catalog] => [`a prop ${name}`, { e: { props: [name] } }]),
    ...refused.map((name): [string, Catalog] => [`an event ${name}`, { [name]: {} }]),
    ["a value named for an id", { e: { value: "userId" } }],
    ["an id in an event name", { job_finished_9912: {} }],
    ["an empty name", { "": {} }],
    ["a long name", { ["x".repeat(97)]: {} }],
    ["a prop listed twice", { e: { props: ["a", "a"] } }],
    ["too many props", { e: { props: Array.from({ length: 21 }, (_, i) => `p${i}`) } }],
  ];

  it.each(badCatalogs)("never writes %s", (_, bad) => {
    const METRICS = dataset();
    const env = { KIFF_METRICS: "analytics-engine", METRICS };
    const sink = createMetrics(env, bad);
    expect(sink.problem).toBeTruthy();
    for (const [name, { props = [], value }] of Object.entries(bad)) {
      sink.record({
        name,
        props: Object.fromEntries(props.map((prop) => [prop, "x"])),
        ...(value === undefined ? {} : { value: 991 }),
      });
    }
    expect(METRICS.writeDataPoint).not.toHaveBeenCalled();
    expect(() => createMetrics(env, bad, { strict: true })).toThrow(/^metrics: /);
    expect(() => createMetrics({}, bad, { strict: true })).toThrow(/^metrics: /);
  });

  const privateFields = [
    "sub",
    "jwtSub",
    "sid",
    "jti",
    "token",
    "tokens",
    "accessToken",
    "access_token",
    "accesstoken",
    "password",
    "pass_word",
    "secret",
    "clientSecret",
    "apiKey",
    "api_key",
    "apikey",
    "x-api-key",
    "privateKey",
    "cookie",
    "memberid",
    "memberId",
    "ownerid",
    "deviceId",
    "nickname",
    "firstName",
    "first_name",
    "lastName",
    "fullName",
    "fileName",
    "phone",
    "phoneNumber",
    "home_address",
    "birthdate",
    "e_mail",
  ];

  it.each(privateFields)("never writes a prop or a value named %s", (name) => {
    for (const bad of [{ e: { props: [name] } }, { e: { value: name } }]) {
      const { METRICS, sink } = withCatalog(bad);
      expect(sink.problem).toBeTruthy();
      sink.record({ name: "e" });
      expect(METRICS.writeDataPoint).not.toHaveBeenCalled();
    }
  });

  const ordinaryFields = [
    "status",
    "format",
    "source_kind",
    "via",
    "quality",
    "operation",
    "result",
    "mode",
    "repos",
    "trashed",
    "network",
    "step",
    "provider",
    "credential",
    "duration_ms",
    "name",
    "format_name",
    "subtype",
    "sub_type",
    "submitted",
    "sort_key",
    "cache_key",
    "key_kind",
    "token_count",
    "token_type",
    "password_length",
    "member_count",
    "owner_type",
    "cookie_consent",
    "auth_method",
    "is_mobile",
    "microphone",
    "paid",
    "valid",
    "side",
  ];

  const ordinaryEvents = [
    "job_finished",
    "job_rejected_cost",
    "queue_wait",
    "lfs_batch",
    "gc_run",
    "delivery_finished",
    "post_scheduled",
    "connection_setup",
    "login",
    "verify",
    "upload_completed",
    "token_refreshed",
    "password_reset",
    "api_key_created",
    "phone_verified",
  ];

  it.each(ordinaryFields)("records a prop and a value named %s", (name) => {
    for (const good of [{ e: { props: [name] } }, { e: { value: name } }]) {
      const { METRICS, sink } = withCatalog(good);
      expect(sink.problem).toBeUndefined();
      sink.record({ name: "e" });
      expect(METRICS.writeDataPoint).toHaveBeenCalledOnce();
    }
  });

  it.each(ordinaryEvents)("records an event named %s", (name) => {
    const { METRICS, sink } = withCatalog({ [name]: {} });
    expect(sink.problem).toBeUndefined();
    sink.record({ name });
    expect(METRICS.writeDataPoint).toHaveBeenCalledOnce();
  });

  const broken: [string, unknown][] = [
    ["a null catalog", null],
    ["no catalog", undefined],
    ["a catalog that is a number", 5],
    ["a null event", { e: null }],
    ["an event that is a string", { e: "props" }],
    ["props that are a number", { e: { props: 5 } }],
    ["props that are a string", { e: { props: "status" } }],
    ["props that are null", { e: { props: null } }],
    ["a prop that is not a string", { e: { props: [5] } }],
    ["a value that is not a string", { e: { value: 5 } }],
  ];

  it.each(broken)("does not crash on %s", (_, bad) => {
    const { METRICS, sink } = withCatalog(bad);
    expect(sink.problem).toBeTruthy();
    expect(() => sink.record({ name: "e", props: { status: "ok" } })).not.toThrow();
    expect(METRICS.writeDataPoint).not.toHaveBeenCalled();
    expect(createMetrics({}, bad as Catalog)).toBe(noopSink);
    expect(() => createMetrics({}, bad as Catalog, { strict: true })).toThrow(/^metrics: /);
  });

  it("still records the events that keep the rules", () => {
    const METRICS = dataset();
    const mixed = {
      job_finished: { props: ["status", "source_kind", "via", "shipped", "zip", "paid"] },
      e: { props: ["email"] },
    };
    const sink = createMetrics({ KIFF_METRICS: "analytics-engine", METRICS }, mixed);
    sink.record({ name: "job_finished" });
    sink.record({ name: "e", props: { email: "x" } });
    expect(METRICS.writeDataPoint).toHaveBeenCalledOnce();
  });
});

it("has no runtime dependencies (D44)", () => {
  expect(Object.keys(manifest)).not.toContain("dependencies");
  expect(Object.keys(manifest)).not.toContain("peerDependencies");
});
