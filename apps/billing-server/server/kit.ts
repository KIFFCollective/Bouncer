import { createKit, type Kit } from "@kiffcollective/bouncer-kit";
import { env } from "void/env";

let kit: Kit | null = null;

/** This app is a kit consumer like any other (D31). */
export function getKit(): Kit {
  if (kit === null) {
    const authUrl = env.BOUNCER_AUTH_URL.replace(/\/+$/, "");
    kit = createKit({
      authUrl,
      issuer: new URL(authUrl).origin,
      audience: new URL(env.BOUNCER_APP_URL).origin,
    });
  }
  return kit;
}
