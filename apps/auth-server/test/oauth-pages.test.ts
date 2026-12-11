import { makeSignature } from "better-auth/crypto";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  chooseOrganization,
  describeConsent,
  signedOAuthQuery,
  verifiedOAuthQuery,
} from "../server/services/oauth.ts";
import type { BouncerAuth } from "../server/void-auth.ts";

const secret = "test-secret-test-secret-test-secret";
const configured = [
  { app: "demo", origin: "https://demo.example.com" },
  { app: "paparazzi", origin: "https://paparazzi.example.com" },
];

/** A query signed as the provider signs it: HMAC over the parameters sorted by name. */
async function sign(entries: Record<string, string>, expiresIn = 600): Promise<string> {
  const params = new URLSearchParams({
    ...entries,
    exp: String(Math.floor(Date.now() / 1000) + expiresIn),
  });
  params.sort();
  params.append("sig", await makeSignature(params.toString(), secret));
  return params.toString();
}

function fakeAuth() {
  const api = {
    getOAuthClientPublic: vi.fn(async () => ({ client_name: "Some client" })),
    setActiveOrganization: vi.fn(async () => ({})),
    oauth2Continue: vi.fn(async () => ({ url: "/consent?next" })),
  };
  return { api, auth: { api, $context: Promise.resolve({ secret }) } as unknown as BouncerAuth };
}

const page = (query: string) => `https://auth.example.com/consent?${query}`;
const request = () => new Request("https://auth.example.com/choose-organization?choose");

describe("verifiedOAuthQuery", () => {
  it("accepts a signed query, with or without the pages' error flags", async () => {
    const { auth } = fakeAuth();
    const query = await sign({ client_id: "abc" });
    const expected = signedOAuthQuery(page(query));
    expect(await verifiedOAuthQuery(auth, page(query))).toBe(expected);
    expect(await verifiedOAuthQuery(auth, page(`${query}&bouncer_error=1&outside_error=1`))).toBe(
      expected,
    );
  });

  it("refuses unsigned, altered and expired queries", async () => {
    const { auth } = fakeAuth();
    const query = await sign({ client_id: "abc" });
    for (const bad of [
      "client_id=abc",
      "client_id=abc&sig=forged&exp=9999999999",
      query.replace("client_id=abc", "client_id=xyz"),
      `${query}&resource=https%3A%2F%2Fpaparazzi.example.com`,
      await sign({ client_id: "abc" }, -60),
    ]) {
      expect(await verifiedOAuthQuery(auth, page(bad))).toBeNull();
    }
  });
});

describe("describeConsent", () => {
  it("names the app the token is for, from the request's resource", async () => {
    const { auth } = fakeAuth();
    const query = await sign({ client_id: "abc", resource: "https://paparazzi.example.com" });
    const consent = await describeConsent(auth, new Headers(), query, configured);
    expect(consent.anyAudience).toBe(false);
    expect(consent.audiences).toEqual([
      { name: "Paparazzi", resource: "https://paparazzi.example.com" },
    ]);
  });

  it("lists every app when the request names none", async () => {
    const { auth } = fakeAuth();
    const consent = await describeConsent(auth, new Headers(), "client_id=abc", configured);
    expect(consent.anyAudience).toBe(true);
    expect(consent.audiences.map(({ name }) => name)).toEqual(["Demo app", "Paparazzi"]);
  });
});

describe("chooseOrganization", () => {
  it("switches the organization only after the query verifies", async () => {
    const { auth, api } = fakeAuth();
    const query = await sign({ client_id: "abc" });
    await expect(chooseOrganization(auth, request(), `${query}x`, "org1")).rejects.toThrow();
    expect(api.setActiveOrganization).not.toHaveBeenCalled();
    expect(await chooseOrganization(auth, request(), query, "org1")).toBe("/consent?next");
    expect(api.setActiveOrganization).toHaveBeenCalledOnce();
  });
});
