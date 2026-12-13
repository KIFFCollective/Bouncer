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
  /** The person's answer. `denied` records nothing. */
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

// D47 and SPEC 19: these never belong in metrics. A guard against slips, matched on the
// name only; it cannot see what a prop actually holds.
const FORBIDDEN_PROPS = new Set([
  "email",
  "idempotencykey",
  "ip",
  "ipaddress",
  "orgid",
  "organizationid",
  "principalid",
  "userid",
]);

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

/** Checks the app's event list once, at startup. A bad catalog is a bug, so it throws. */
export function defineCatalog<const C extends Catalog>(catalog: C): C {
  for (const [name, { props = [] }] of Object.entries(catalog)) {
    if (name === "" || byteLength(name) > MAX_NAME_BYTES) {
      throw new Error(`metrics: event name "${name}" must be 1 to ${MAX_NAME_BYTES} bytes`);
    }
    if (props.length > MAX_PROPS) {
      throw new Error(`metrics: event "${name}" has more than ${MAX_PROPS} props`);
    }
    if (new Set(props).size !== props.length) {
      throw new Error(`metrics: event "${name}" lists a prop twice`);
    }
    for (const prop of props) {
      if (FORBIDDEN_PROPS.has(prop.toLowerCase().replaceAll(/[_-]/g, ""))) {
        throw new Error(`metrics: event "${name}" may not have a prop named "${prop}"`);
      }
    }
  }
  return catalog;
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
  return {
    enabled: true,
    record(event) {
      try {
        const cleaned = clean(catalog, event, strict);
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
 * The sink the deployer asked for. Two switches are needed: `KIFF_METRICS` names the
 * provider and the provider's resource exists (D45). Anything else records nothing.
 */
export function createMetrics(
  env: object,
  catalog: Catalog,
  { consent = "unknown", strict = false }: MetricsOptions = {},
): MetricsSink {
  const { KIFF_METRICS: provider, METRICS: binding } = env as Record<string, unknown>;
  const off = (problem?: string) => offSink(catalog, strict, problem);
  if (!provider || provider === "off" || consent === "denied") return off();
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
