#!/usr/bin/env node
// Production secrets for this project, kept in Infisical and pushed to Cloudflare.
// Owned by the Pancakes template: `pancakes update` replaces this file.
// Node only, no dependencies. Never prints a secret value. See docs/TECH_STACK.md
// module 8.8 and the newsecret skill.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

const USAGE = `Production secrets: Infisical is the store, the Cloudflare Worker gets copies.

  node scripts/secrets.mjs status            what is in Infisical, on the Worker and in env.ts
  node scripts/secrets.mjs list              names stored in Infisical for production
  node scripts/secrets.mjs gen NAME [BYTES]  make a random key (default 32 bytes) and store it
       --shared: store it in the shared folder for other apps too, and link it here
  node scripts/secrets.mjs gen-jwk NAME      make an ES256 private JWK (for example an OAuth
                                             client key) and store it
  node scripts/secrets.mjs link NAME         use the shared secret NAME from the shared folder
  node scripts/secrets.mjs adopt NAME...     let push replace a Worker value set by hand
                                             (only once the maintainer has put the real
                                             value in Infisical)
  node scripts/secrets.mjs push              copy stored values to the Worker
                                             (\`pnpm run deploy\` runs this first)

Settings: package.json "secrets": { "project": "<infisical project id>",
  "path": "/<folder, unique per app>", "env": "prod", "shared": "/shared" }.
Credentials: INFISICAL_CLIENT_ID and INFISICAL_CLIENT_SECRET (a machine identity).
INFISICAL_API_URL overrides https://app.infisical.com/api.`;

const NAME_RE = /^[A-Z][A-Z0-9_]*$/;
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const FOLDER_RE = /^(\/[A-Za-z0-9_-]+)+$/;
// An Infisical reference that did not expand, such as ${prod.shared.NAME}.
const REF_RE = /\$\{[\w.-]+\}/;
// Kept in the app's own folder. Records which Worker the folder belongs to and which
// names push has set (or the maintainer adopted), so push never replaces a value that
// someone set by hand. Never pushed: it is not declared in env.ts.
const STATE_KEY = "PANCAKES_WORKER_STATE";
// The package manager that ran this script (npm or pnpm), for the commands it suggests.
const RUN = `${(process.env.npm_config_user_agent ?? "pnpm").split("/")[0]} run`;
const API = (process.env.INFISICAL_API_URL || "https://app.infisical.com/api").replace(/\/$/, "");

function fail(message) {
  console.error(`secrets: ${message}`);
  process.exit(1);
}

function warn(message) {
  console.error(`secrets: ${message}`);
}

function settings() {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const s = pkg.secrets ?? {};
  if (!s.project) fail('package.json needs "secrets": { "project": "<infisical project id>" }.');
  if (!s.path) {
    fail('package.json "secrets" needs "path": "/<folder>", unique to this app (module 8.8).');
  }
  const shared = s.shared ?? "/shared";
  for (const p of [s.path, shared]) {
    if (!FOLDER_RE.test(p)) fail(`folder "${p}" must look like /name or /name/sub.`);
  }
  if (s.path === shared) fail('"path" and "shared" must be different folders.');
  return { project: s.project, path: s.path, env: s.env ?? "prod", shared };
}

// A Windows user variable set after this terminal started is not in process.env yet.
function readCredential(name) {
  if (process.env[name]) return process.env[name];
  if (process.platform === "win32") {
    try {
      const out = execFileSync("reg", ["query", "HKCU\\Environment", "/v", name], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      const m = out.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`));
      if (m) return m[1].trim();
    } catch {}
  }
  return undefined;
}

function credential(name) {
  return (
    readCredential(name) ??
    fail(`${name} is not set. See docs/TECH_STACK.md module 8.8 (per machine, once).`)
  );
}

// --------------------------------------------------------------------------- Infisical

async function api(method, path, { token, query, body } = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v));
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    // The error names the cause (timeout, DNS, refused), never the request body.
    fail(`could not reach Infisical (${err.cause?.code ?? err.name}).`);
  }
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {}
  return { ok: res.ok, status: res.status, data, message: data.message ?? text.slice(0, 200) };
}

async function login() {
  const r = await api("POST", "/v1/auth/universal-auth/login", {
    body: {
      clientId: credential("INFISICAL_CLIENT_ID"),
      clientSecret: credential("INFISICAL_CLIENT_SECRET"),
    },
  });
  if (!r.ok) fail(`Infisical login failed (${r.status}): ${r.message}`);
  return r.data.accessToken;
}

async function ensureFolder(token, s, path) {
  let parent = "/";
  for (const part of path.split("/").filter(Boolean)) {
    const r = await api("POST", "/v1/folders", {
      token,
      body: { workspaceId: s.project, environment: s.env, name: part, path: parent },
    });
    if (!r.ok && !(r.status === 400 && /already exists/i.test(r.message))) {
      fail(`could not create folder ${s.env}:${parent}${part} (${r.status}): ${r.message}`);
    }
    parent = `${parent === "/" ? "" : parent}/${part}`;
  }
}

// expand=false returns references as written (`${prod.shared.NAME}`), not their values.
async function listSecrets(token, s, path, { expand = true } = {}) {
  const r = await api("GET", "/v3/secrets/raw", {
    token,
    query: {
      workspaceId: s.project,
      environment: s.env,
      secretPath: path,
      expandSecretReferences: expand,
    },
  });
  if (r.status === 404) return [];
  if (!r.ok) fail(`could not read ${s.env}:${path} (${r.status}): ${r.message}`);
  return r.data.secrets ?? [];
}

async function writeSecret(token, s, name, value, path, { update = false } = {}) {
  const r = await api(update ? "PATCH" : "POST", `/v3/secrets/raw/${encodeURIComponent(name)}`, {
    token,
    body: {
      workspaceId: s.project,
      environment: s.env,
      secretPath: path,
      secretValue: value,
      type: "shared",
    },
  });
  if (!r.ok) fail(`could not store ${name} in ${s.env}:${path} (${r.status}): ${r.message}`);
}

function readState(secrets) {
  const x = secrets.find((y) => y.secretKey === STATE_KEY);
  if (!x) return { exists: false, worker: null, names: [] };
  try {
    const v = JSON.parse(x.secretValue);
    return { exists: true, worker: v.worker ?? null, names: Array.isArray(v.names) ? v.names : [] };
  } catch {
    fail(`${STATE_KEY} in Infisical is not valid JSON. Fix or delete it by hand.`);
  }
}

async function saveState(token, s, state, worker, names) {
  const value = JSON.stringify({ worker, names: [...new Set(names)].sort(byName) });
  await ensureFolder(token, s, s.path);
  await writeSecret(token, s, STATE_KEY, value, s.path, { update: state.exists });
}

function checkOwner(state, worker) {
  if (state.worker && worker && state.worker !== worker) {
    fail(
      `Infisical folder belongs to Worker "${state.worker}", not "${worker}". Two apps share ` +
        'one folder: give this app its own "path" in package.json "secrets".',
    );
  }
}

// ------------------------------------------------------------------------- Void, env.ts

// The Worker name Void deploys to, from the config `void prepare` writes (postinstall).
function workerName({ required = true } = {}) {
  const file = ".void-wrangler.jsonc";
  // Void can record the deployed Worker in void.lock.json instead.
  if (!existsSync(file) && existsSync("void.lock.json")) {
    const name = JSON.parse(readFileSync("void.lock.json", "utf8")).resolved?.name;
    if (name) return name;
  }
  if (!existsSync(file)) {
    if (required) fail(`${file} is missing. Run pnpm install (its postinstall runs void prepare).`);
    return null;
  }
  const text = readFileSync(file, "utf8");
  try {
    return JSON.parse(text).name ?? null;
  } catch {
    return text.match(/^\s{0,2}"name"\s*:\s*"([^"]+)"/m)?.[1] ?? null;
  }
}

// `void secret` has no --platform flag. It reads the choice from .void/project.json, which
// is gitignored, so a new machine or CI does not have it and Void would ask for a Void
// platform login. Write it only when nothing has chosen a platform yet.
function selectCloudflare() {
  const file = ".void/project.json";
  if (existsSync(file)) return;
  mkdirSync(".void", { recursive: true });
  writeFileSync(file, '{ "platform": "cloudflare" }\n');
}

// Void's CLI run with this Node, never through a shell or pnpm: no argument is parsed by
// cmd.exe, and pnpm cannot start an install first.
function runVoid(args, input = "") {
  const pkgFile = resolve("node_modules/void/package.json");
  if (!existsSync(pkgFile)) fail("Void is not installed. Run pnpm install.");
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
  const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.void;
  selectCloudflare();
  const r = spawnSync(process.execPath, [resolve("node_modules/void", bin), ...args], {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    windowsHide: true,
    timeout: 180_000,
  });
  // Strip colour codes; Void's messages name secrets, never their values.
  const output = stripVTControlCharacters(`${r.stdout ?? ""}${r.stderr ?? ""}`).trim();
  return { ok: r.status === 0, output };
}

// Names set on the Worker. { ok: false } when they cannot be read.
function workerSecrets() {
  const r = runVoid(["secret", "list"]);
  if (r.ok) {
    const names = [];
    for (const line of r.output.split(/\r?\n/)) {
      const m = line.match(/^[\s│|]*([A-Z][A-Z0-9_]*)[\s│|]*$/);
      if (m) names.push(m[1]);
    }
    return { ok: true, names };
  }
  // A Worker that does not exist yet has no secrets. Cloudflare code 10007 is "not found".
  if (/\b10007\b|worker[^\n]*(not found|does not exist)/i.test(r.output)) {
    return { ok: true, names: [], missing: true };
  }
  return { ok: false, names: [], message: r.output };
}

// The env.ts schema, loaded the way Void loads it (Node strips the types).
async function envSchema() {
  const candidates = ["env.ts", "env.mts", "env.js", "env.mjs"].flatMap((f) => [f, `src/${f}`]);
  const file = candidates.find((f) => existsSync(f));
  if (!file) fail("env.ts not found.");
  try {
    await import(pathToFileURL(resolve(file)).href);
  } catch (err) {
    fail(`could not load ${file}: ${err.message}`);
  }
  // Internal export, used by Void's own `void secret put` check (Void 1.12.2).
  const schema = (await import("void/env"))._getRegisteredSchema?.();
  if (!schema) fail(`${file} did not call defineEnv().`);
  return schema;
}

async function passes(schema, name, value) {
  const result = await schema[name]["~standard"].validate(value);
  return !result.issues;
}

// ---------------------------------------------------------------------------- commands

function checkName(name) {
  if (!name || !NAME_RE.test(name)) fail("give a NAME in capitals, digits and underscores.");
  if (name === STATE_KEY) fail(`${STATE_KEY} is reserved for this script.`);
}

// Refuse to put a new value in Infisical for a name the Worker already has from
// somewhere else: push would later replace a live value, maybe an encryption key.
function refuseIfOnWorker(name, appSecrets) {
  if (appSecrets.some((x) => x.secretKey === name)) return;
  const remote = workerSecrets();
  if (remote.ok && remote.names.includes(name)) {
    fail(
      `${name} is already set on the Worker but is not in Infisical. Its value must come ` +
        "from the maintainer's backup, not a new one. Ask them to put it in Infisical " +
        "(module 8.8, onboarding), then adopt it.",
    );
  }
}

async function cmdGen(s, name, extra, shared) {
  checkName(name);
  const bytes = extra ? Number(extra) : 32;
  if (!Number.isInteger(bytes) || bytes < 16) fail("BYTES must be a whole number, 16 or more.");
  const token = await login();
  const app = await listSecrets(token, s, s.path, { expand: false });
  checkOwner(readState(app), workerName({ required: false }));
  refuseIfOnWorker(name, app);
  const where = shared ? s.shared : s.path;
  const existing = where === s.path ? app : await listSecrets(token, s, where);
  if (existing.some((x) => x.secretKey === name)) {
    console.log(`${name} already exists in Infisical ${s.env}:${where}; kept it.`);
  } else {
    await ensureFolder(token, s, where);
    await writeSecret(token, s, name, randomBytes(bytes).toString("hex"), where);
    console.log(`${name} made (${bytes} bytes) and stored in Infisical ${s.env}:${where}.`);
  }
  if (shared) await linkShared(token, s, name, app);
  console.log(`"${RUN} deploy" sends it to the Worker.`);
}

// An ES256 private key as a JWK with a kid, for signing client assertions. Web Crypto
// only, so no dependency. The kid names the day it was made, which tells keys apart
// during a rotation.
async function makeEs256Jwk() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const kid = `key-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`;
  return JSON.stringify({ kty, crv, x, y, d, alg: "ES256", kid });
}

async function cmdGenJwk(s, name) {
  checkName(name);
  const token = await login();
  const app = await listSecrets(token, s, s.path, { expand: false });
  checkOwner(readState(app), workerName({ required: false }));
  refuseIfOnWorker(name, app);
  if (app.some((x) => x.secretKey === name)) {
    console.log(`${name} already exists in Infisical ${s.env}:${s.path}; kept it.`);
  } else {
    await ensureFolder(token, s, s.path);
    await writeSecret(token, s, name, await makeEs256Jwk(), s.path);
    console.log(`${name} made (ES256 JWK) and stored in Infisical ${s.env}:${s.path}.`);
  }
  console.log(`"${RUN} deploy" sends it to the Worker.`);
}

async function linkShared(token, s, name, app) {
  const ref = `\${${s.env}${s.shared.replaceAll("/", ".")}.${name}}`;
  const own = app.find((x) => x.secretKey === name);
  if (own) {
    if (own.secretValue === ref) {
      console.log(`${name} is already linked to ${s.env}:${s.shared}/${name}.`);
      return;
    }
    fail(
      `${name} exists in ${s.env}:${s.path} as this app's own value, so it is not linked. ` +
        "Sharing it would change the value this app uses: decide with the maintainer first.",
    );
  }
  if (!(await listSecrets(token, s, s.shared)).some((x) => x.secretKey === name)) {
    fail(`${name} is not in Infisical ${s.env}:${s.shared}. Make it with: gen ${name} --shared`);
  }
  refuseIfOnWorker(name, app);
  await ensureFolder(token, s, s.path);
  await writeSecret(token, s, name, ref, s.path);
  console.log(`${name} linked to ${s.env}:${s.shared}/${name}.`);
}

async function cmdAdopt(s, names) {
  if (names.length === 0) fail("give one or more NAMEs to adopt.");
  names.forEach(checkName);
  const token = await login();
  const app = await listSecrets(token, s, s.path);
  const state = readState(app);
  const worker = workerName();
  checkOwner(state, worker);
  for (const name of names) {
    if (!app.some((x) => x.secretKey === name)) {
      fail(`${name} is not in Infisical ${s.env}:${s.path}. Put the real value there first.`);
    }
  }
  await saveState(token, s, state, worker, [...state.names, ...names]);
  for (const name of names) {
    console.log(`${name} adopted: push may now replace the Worker's value with Infisical's.`);
  }
}

async function cmdPush(s) {
  // Someone deploying their own copy of an open source project has no access to the
  // maintainer's Infisical. They set Worker secrets with `void secret put` instead, and
  // `void deploy` still refuses if a required one is missing.
  const id = readCredential("INFISICAL_CLIENT_ID");
  const secret = readCredential("INFISICAL_CLIENT_SECRET");
  if (!id && !secret) {
    warn(
      "no Infisical credentials (INFISICAL_CLIENT_ID, INFISICAL_CLIENT_SECRET); push " +
        "skipped. Set Worker secrets with `void secret put NAME` (module 8.8, deploying " +
        "without Infisical).",
    );
    return;
  }
  const token = await login();
  const app = await listSecrets(token, s, s.path);
  const state = readState(app);
  const worker = workerName();
  checkOwner(state, worker);
  const schema = await envSchema();
  const remote = workerSecrets();
  if (!remote.ok) {
    fail(
      `could not list the Worker's secrets, so push cannot tell what it would replace.\n${remote.message}`,
    );
  }
  const ready = [];
  const problems = [];
  for (const x of app) {
    const name = x.secretKey;
    if (name === STATE_KEY) continue;
    if (!NAME_RE.test(name)) {
      warn(`skipped "${name}": not a valid name (capitals, digits, underscores).`);
    } else if (name.startsWith("VITE_")) {
      warn(`skipped ${name}: VITE_ values are public and belong in the build, not Worker secrets.`);
    } else if (!Object.hasOwn(schema, name)) {
      warn(`skipped ${name}: not declared in env.ts yet.`);
    } else if (x.secretValue === "") {
      warn(`skipped ${name}: empty in Infisical.`);
    } else if (REF_RE.test(x.secretValue)) {
      problems.push(`${name} links to a secret that does not exist.`);
    } else if (!(await passes(schema, name, x.secretValue))) {
      problems.push(`${name} does not pass its check in env.ts.`);
    } else if (remote.names.includes(name) && !state.names.includes(name)) {
      problems.push(
        `${name} is already on the Worker, set outside this script; pushing would replace it. ` +
          `If Infisical holds the real value, the maintainer says so and you run: ` +
          `${RUN} secrets adopt ${name}`,
      );
    } else {
      ready.push(x);
    }
  }
  if (problems.length) {
    for (const p of problems) console.error(`  ${p}`);
    fail("nothing was pushed.");
  }
  if (ready.length === 0) {
    console.log(`Nothing to push from Infisical ${s.env}:${s.path}.`);
    return;
  }
  // One `void secret put` per value, read from stdin. (`void secret sync` is broken on
  // Cloudflare at Void 1.12.2 and 1.13.0, trap 9.37.) Each put makes a new Worker version.
  const done = [];
  for (const x of ready) {
    const r = runVoid(["secret", "put", x.secretKey], x.secretValue);
    if (!r.ok) {
      if (done.length) await saveState(token, s, state, worker, [...state.names, ...done]);
      console.error(r.output);
      fail(
        `could not set ${x.secretKey} on the Worker. Set before it: ${done.join(", ") || "none"}.`,
      );
    }
    done.push(x.secretKey);
    console.log(`${x.secretKey} set on the Worker.`);
  }
  if (done.some((n) => !state.names.includes(n)) || state.worker !== worker) {
    await saveState(token, s, state, worker, [...state.names, ...done]);
  }
}

async function cmdStatus(s) {
  const token = await login();
  const app = await listSecrets(token, s, s.path);
  const state = readState(app);
  const worker = workerName();
  const schema = await envSchema();
  const remote = workerSecrets();
  const stored = new Set(app.map((x) => x.secretKey).filter((n) => n !== STATE_KEY));
  const declared = new Set(Object.keys(schema).filter((n) => !n.startsWith("VITE_")));
  const onWorker = new Set(remote.names);
  console.log(`Infisical ${s.env}:${s.path}, Worker "${worker}"`);
  if (state.worker && state.worker !== worker) {
    console.log(`  WARNING: this folder belongs to Worker "${state.worker}".`);
  }
  if (!remote.ok) console.log(`  Worker secrets unknown:\n${remote.message}`);
  if (remote.missing) console.log("  The Worker does not exist yet.");
  const yes = (b) => (b ? "yes" : "-");
  const rows = [["NAME", "INFISICAL", "WORKER", "ENV.TS", "PUSH"]];
  for (const name of [...new Set([...stored, ...declared, ...onWorker])].sort(byName)) {
    const i = stored.has(name);
    const w = remote.ok ? onWorker.has(name) : null;
    const d = declared.has(name);
    let note;
    if (i && !d) note = "skips it (not in env.ts)";
    else if (i && w === null) note = "?";
    else if (i && !w) note = "adds it";
    else if (i && state.names.includes(name)) note = "refreshes it";
    else if (i) note = "REFUSES: on the Worker from elsewhere; adopt once the value is checked";
    else if (w && name === "BETTER_AUTH_SECRET") note = "leaves it (made by Void; not backed up)";
    else if (w) note = "leaves it (NOT BACKED UP in Infisical)";
    else note = "nothing to send (not set anywhere)";
    rows.push([name, yes(i), w === null ? "?" : yes(w), yes(d), note]);
  }
  const width = rows[0].slice(0, 4).map((_, c) => Math.max(...rows.map((r) => r[c].length)));
  for (const r of rows) {
    console.log(
      `  ${r
        .slice(0, 4)
        .map((v, c) => v.padEnd(width[c]))
        .join("  ")}  ${r[4]}`,
    );
  }
}

// ------------------------------------------------------------------------------- main

const argv = process.argv.slice(2);
const shared = argv.includes("--shared");
const [command, ...rest] = argv.filter((a) => a !== "--shared");

if (!command || command === "help" || command === "--help") {
  console.log(USAGE);
} else {
  const s = settings();
  if (command === "list") {
    const app = await listSecrets(await login(), s, s.path);
    const names = app.map((x) => x.secretKey).filter((n) => n !== STATE_KEY);
    if (names.length === 0) console.log(`No secrets in Infisical ${s.env}:${s.path}.`);
    for (const n of names) console.log(n);
  } else if (command === "gen") {
    await cmdGen(s, rest[0], rest[1], shared);
  } else if (command === "gen-jwk") {
    await cmdGenJwk(s, rest[0]);
  } else if (command === "link") {
    checkName(rest[0]);
    const token = await login();
    const app = await listSecrets(token, s, s.path, { expand: false });
    checkOwner(readState(app), workerName({ required: false }));
    await linkShared(token, s, rest[0], app);
  } else if (command === "adopt") {
    await cmdAdopt(s, rest);
  } else if (command === "push") {
    await cmdPush(s);
  } else if (command === "status") {
    await cmdStatus(s);
  } else {
    console.error(USAGE);
    process.exit(1);
  }
}
