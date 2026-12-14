/**
 * Opt-in metrics (SPEC 19, D40 to D48). With no `KIFF_METRICS` nothing is recorded and
 * nothing leaves the process. There is no default endpoint anywhere in this package.
 * This package imports nothing (D44).
 */

export type Prop = string | number | boolean;

export interface MetricEvent {
  /** An event name declared in the app's catalog. */
  name: string;
  /** Only props the catalog lists for this event are kept. */
  props?: Record<string, Prop>;
  /** Kept only if the catalog declares a value for this event, for example a duration. */
  value?: number;
}

export interface MetricsSink {
  readonly enabled: boolean;
  /** Set when `KIFF_METRICS` asks for something that cannot work. For the health route. */
  readonly problem?: string;
  /** Never awaits. Never throws, unless `strict` was asked for and the event breaks the catalog. */
  record(event: MetricEvent): void;
  /** Call through `ctx.waitUntil`. */
  flush(): Promise<void>;
}

export interface EventDefinition {
  /** Allowed prop names. Their order is the column order in storage, so only append. */
  readonly props?: readonly string[];
  /** What the event's number means, for example `"duration_ms"`. */
  readonly value?: string;
}

export type Catalog = Readonly<Record<string, EventDefinition>>;

export type Consent = "granted" | "denied" | "unknown";

export interface MetricsOptions {
  /** The person's answer. Only `granted`, `unknown` or leaving it out records anything. */
  consent?: Consent;
  /**
   * For tests: `record` throws on anything outside the catalog, also while metrics are off.
   * Leave it unset in production, where the offending part is dropped.
   */
  strict?: boolean;
}

// Analytics Engine limits: 20 blobs and a 96 byte index per data point.
const MAX_PROPS = 20;
const MAX_NAME_BYTES = 96;
// Ours, not Cloudflare's: a prop is a short label, and a long string is likely free text.
const MAX_VALUE_BYTES = 96;

// D47 and SPEC 19: nothing that identifies a person or a session, and no secrets, belongs in
// metrics. A guard against slips that reads declared names only; it cannot see what a value
// holds, and a word it does not list passes. Names are split into words at camelCase and
// punctuation, and neighbouring words are also read as one, so `userId` and `api_key` match.

// Refused in every name: event, prop and value.
const FORBIDDEN_WORD =
  /^(?:(?:e?mail|ip|ipv4|ipv6|id|uid|uuid|guid|org)s?|(?:client|remote)(?:id|ip)s?)$/;
// Also caught when run together with what follows, as in `username` or `accountid`.
const FORBIDDEN_START =
  /^(?:email|user|account|session|principal|ledger|organi[sz]ation|orgid|ipaddr|idempotency)/;
// A long number in a name is an id that was built into it.
const LONG_NUMBER = /\d{4}/;

// Refused in prop and value names only, because those carry a value. An event name is a
// fixed string, so `token_refreshed` or `password_reset` says nothing about anyone.
const PRIVATE_WORD = [
  // People.
  /^(?:person|member|owner|author|actor|customer|visitor|subject|nickname|surname)s?$/,
  /^(?:member|owner|author|actor|customer|visitor|person|device|subscriber|tenant)ids?$/,
  /^(?:first|last|full|real|display|given|family|middle|maiden|legal|nick|screen|file)names?$/,
  /^(?:(?:tele|cell|mobile)?phones?(?:number|no)?s?|mobilenumbers?|msisdn)$/,
  /^(?:address(?:es)?|ssn|dob|birthday|birthdate)$/,
  // Sessions and secrets.
  /^(?:sid|jti|jwt|pwd|passphrase|bearer)s?$/,
  /(?:token|secret|password|passwd)s?$/,
  /(?:api|private|secret|access|signing|encryption|ssh)keys?$/,
];
// Ordinary as part of a name (`sub_type`, `cookie_consent`), so refused only at its end.
const PRIVATE_LAST_WORD = /^(?:sub|cookie|cookies)$/;
// A name ending like this describes the thing and does not carry it: `token_count`.
const DESCRIBES = /^(?:count|kind|type|method|status|result|length)$/;

const words = (name: string): string[] =>
  name
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");

const withPairs = (parts: string[]): string[] => [
  ...parts,
  ...parts.slice(1).map((word, i) => `${parts[i]}${word}`),
];

const forbidden = (name: string): boolean =>
  LONG_NUMBER.test(name) ||
  withPairs(words(name)).some((word) => FORBIDDEN_WORD.test(word) || FORBIDDEN_START.test(word));

/** For a prop or value name. */
function forbiddenField(name: string): boolean {
  if (forbidden(name)) return true;
  const parts = words(name);
  const last = parts.at(-1) ?? "";
  if (DESCRIBES.test(last)) return false;
  return (
    PRIVATE_LAST_WORD.test(last) ||
    withPairs(parts).some((word) => PRIVATE_WORD.some((pattern) => pattern.test(word)))
  );
}

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Why an event's definition cannot be recorded, or `undefined` if it can. */
function definitionProblem(name: string, definition: unknown): string | undefined {
  // The types already say this. A catalog that got round them must not crash a request.
  if (!isObject(definition)) return `event "${name}" is not defined by an object`;
  const { props = [], value } = definition as { props?: unknown; value?: unknown };
  if (!Array.isArray(props) || !props.every((prop) => typeof prop === "string")) {
    return `event "${name}" has props that are not a list of names`;
  }
  if (value !== undefined && typeof value !== "string") {
    return `event "${name}" has a value that is not a name`;
  }
  if (name === "" || byteLength(name) > MAX_NAME_BYTES) {
    return `event name "${name}" must be 1 to ${MAX_NAME_BYTES} bytes`;
  }
  if (forbidden(name)) return `event name "${name}" is not allowed`;
  if (props.length > MAX_PROPS) return `event "${name}" has more than ${MAX_PROPS} props`;
  if (new Set(props).size !== props.length) return `event "${name}" lists a prop twice`;
  const prop = props.find(forbiddenField);
  if (prop !== undefined) return `event "${name}" may not have a prop named "${prop}"`;
  if (value !== undefined && forbiddenField(value)) {
    return `event "${name}" may not have a value named "${value}"`;
  }
  return undefined;
}

/**
 * Types the app's event list. It checks nothing: it runs at module load, where a throw would
 * take down a deployment that has metrics off (D45). `createMetrics` checks the catalog.
 */
export function defineCatalog<const C extends Catalog>(catalog: C): C {
  return catalog;
}

/**
 * Drops events whose definition breaks a rule, so they are never written, whether or not the
 * catalog came through `defineCatalog`. In strict mode the first one throws instead.
 */
function vet(catalog: unknown, strict: boolean): { usable: Catalog; dropped: boolean } {
  const reject = (problem: string): void => {
    if (strict) throw new Error(`metrics: ${problem}`);
  };
  if (!isObject(catalog)) {
    reject("the catalog is not an object");
    return { usable: {}, dropped: true };
  }
  const entries = Object.entries(catalog as Catalog);
  const usable = entries.filter(([name, definition]) => {
    const problem = definitionProblem(name, definition);
    if (problem !== undefined) reject(problem);
    return problem === undefined;
  });
  return { usable: Object.fromEntries(usable), dropped: usable.length < entries.length };
}

/** An event after the catalog filter. */
interface CleanEvent {
  name: string;
  /** In catalog order. `undefined` where the event did not send that prop. */
  props: [string, Prop | undefined][];
  value: number | undefined;
}

const isAllowedValue = (value: unknown): value is Prop => {
  if (typeof value === "string") return byteLength(value) <= MAX_VALUE_BYTES;
  return typeof value === "boolean" || Number.isFinite(value);
};

/**
 * Keeps what the catalog allows. SPEC 19 says `record` never throws, and also that an
 * undeclared event throws in tests. The two only meet through `strict`, which is off unless
 * a test sets it. Messages name the event and prop, never a prop's value.
 */
function clean(catalog: Catalog, event: MetricEvent, strict: boolean): CleanEvent | undefined {
  const reject = (reason: string): void => {
    if (strict) throw new Error(`metrics: ${reason}`);
  };
  const definition = Object.hasOwn(catalog, event.name) ? catalog[event.name] : undefined;
  if (!definition) {
    reject(`event "${event.name}" is not in the catalog`);
    return undefined;
  }
  const allowed = definition.props ?? [];
  const sent = event.props ?? {};
  for (const key of Object.keys(sent)) {
    if (!allowed.includes(key)) reject(`event "${event.name}" has no prop "${key}"`);
  }
  const props = allowed.map((key): [string, Prop | undefined] => {
    const value: unknown = Object.hasOwn(sent, key) ? sent[key] : undefined;
    if (value === undefined || isAllowedValue(value)) return [key, value];
    reject(`prop "${key}" of event "${event.name}" is not a short string, number or boolean`);
    return [key, undefined];
  });
  let value = event.value;
  if (value !== undefined && (definition.value === undefined || !Number.isFinite(value))) {
    reject(`event "${event.name}" takes no such value`);
    value = undefined;
  }
  return { name: event.name, props, value };
}

const flush = async (): Promise<void> => {};

export const noopSink: MetricsSink = Object.freeze({
  enabled: false,
  record() {},
  flush,
});

/** A sink that records nothing. In strict mode it still holds events to the catalog. */
function offSink(catalog: Catalog, strict: boolean, problem?: string): MetricsSink {
  if (!strict && problem === undefined) return noopSink;
  return {
    enabled: false,
    ...(problem === undefined ? {} : { problem }),
    record(event) {
      if (strict) clean(catalog, event, strict);
    },
    flush,
  };
}

function liveSink(
  catalog: Catalog,
  strict: boolean,
  write: (event: CleanEvent) => void,
): MetricsSink {
  const { usable, dropped } = vet(catalog, strict);
  return {
    enabled: true,
    // Names are left out: a health route is public.
    ...(dropped ? { problem: "some catalog events break the rules and are not recorded" } : {}),
    record(event) {
      try {
        const cleaned = clean(usable, event, strict);
        if (cleaned) write(cleaned);
      } catch (error) {
        // A lost data point is acceptable; a failed request is not.
        if (strict) throw error;
      }
    },
    flush,
  };
}

/** The part of a Workers Analytics Engine binding that is used here. */
interface AnalyticsEngineDataset {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
}

const isDataset = (binding: unknown): binding is AnalyticsEngineDataset =>
  typeof (binding as Partial<AnalyticsEngineDataset> | null | undefined)?.writeDataPoint ===
  "function";

/**
 * The sink the deployer asked for. `KIFF_METRICS` names the provider, and a provider that
 * needs a resource also needs that to exist (D45). Anything else records nothing.
 *
 * Make one per invocation. Analytics Engine keeps at most 250 data points per invocation
 * and drops the rest without saying so; nothing here counts them.
 */
export function createMetrics(
  env: object,
  catalog: Catalog,
  { consent = "unknown", strict = false }: MetricsOptions = {},
): MetricsSink {
  const { KIFF_METRICS: provider, METRICS: binding } = env as Record<string, unknown>;
  // In tests a bad catalog fails here, also while metrics are off.
  if (strict) vet(catalog, strict);
  const off = (problem?: string) => offSink(catalog, strict, problem);
  // Consent is often read at run time, so anything unexpected counts as a no.
  const allowed = consent === "granted" || consent === "unknown";
  if (!provider || provider === "off" || !allowed) return off();
  switch (provider) {
    case "analytics-engine":
      if (!isDataset(binding)) return off("METRICS binding missing");
      // The event name is the index (the sampling key), props are blobs in catalog order.
      // Writes do not block and need no flush.
      return liveSink(catalog, strict, ({ name, props, value }) => {
        binding.writeDataPoint({
          indexes: [name],
          blobs: props.map(([, prop]) => (prop === undefined ? "" : String(prop))),
          doubles: value === undefined ? [] : [value],
        });
      });
    case "console":
      // For local development.
      return liveSink(catalog, strict, ({ name, props, value }) => {
        console.log(JSON.stringify({ metric: name, props: Object.fromEntries(props), value }));
      });
    default:
      // The value is not repeated: a health route is public and it could be anything.
      return off("KIFF_METRICS names an unknown provider");
  }
}
