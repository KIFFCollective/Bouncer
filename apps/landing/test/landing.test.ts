import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const page = readFileSync(new URL("../pages/index.svelte", import.meta.url), "utf8");

describe("landing page", () => {
  it("has no script and no analytics", () => {
    expect(page).not.toMatch(/<script|<iframe|<img/i);
    expect(page).not.toMatch(/google-analytics|gtag|plausible|matomo|umami|googletagmanager/i);
  });

  it("has one h1 and an accessible diagram", () => {
    expect(page.match(/<h1[ >]/g)).toHaveLength(1);
    expect(page).toContain('role="img"');
  });

  it("avoids em dashes and filler words", () => {
    expect(page).not.toMatch(/—|seamless|powerful|revolutionary/i);
  });

  it("has a health route that answers ok", () => {
    const route = readFileSync(new URL("../routes/api/health.ts", import.meta.url), "utf8");
    expect(route).toContain("ok: true");
  });
});
