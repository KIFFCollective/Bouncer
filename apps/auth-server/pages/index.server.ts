import { defineHandler, type InferProps } from "void";
import { API_KEY_HEADER, Claim } from "@kiffcollective/bouncer-core";

export type Props = InferProps<typeof loader>;

// M0: proves the workspace import of `core` works in a deployed Worker.
export const loader = defineHandler(() => {
  return { apiKeyHeader: API_KEY_HEADER, claims: Object.values(Claim) };
});
