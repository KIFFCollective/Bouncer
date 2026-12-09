import { describe, expect, it } from "vite-plus/test";
import { actionErrorMessage, FALLBACK_ACTION_ERROR } from "../server/action-errors.ts";
import { withFormErrors } from "../server/page-helpers.ts";
import { AccountError } from "../server/services/accounts.ts";
import { decideUnlink, unlinkRefusal } from "../server/sign-in-methods.ts";

/**
 * What the account page receives for a refused action: Void turns a `ValidationError`
 * into page data `{ errors }`, and its action client into a 422 error with that body and
 * the message "HTTP 422".
 */
async function refusedAction(
  run: () => Promise<unknown>,
): Promise<{ body: unknown; message: string }> {
  try {
    await withFormErrors(run);
  } catch (error) {
    const errors = (error as { errors: Record<string, string> }).errors;
    return { body: { errors }, message: "HTTP 422" };
  }
  throw new Error("the action was not refused");
}

describe("refused remove on the account page", () => {
  const password = { id: "acc-1", providerId: "credential" };
  const google = { id: "acc-2", providerId: "google" };

  it("shows an owner the D26 message, not HTTP 422", async () => {
    const error = await refusedAction(async () => {
      const decision = decideUnlink([password, google], "acc-2", ["owner"]);
      if (!decision.allowed) throw new AccountError("accountId", unlinkRefusal(decision.reason));
    });
    expect(actionErrorMessage(error)).toBe(
      "Organization owners need at least two ways to sign in. Add another method first.",
    );
  });

  it("shows the D22 message for the last method", async () => {
    const error = await refusedAction(async () => {
      const decision = decideUnlink([password], "acc-1", ["member"]);
      if (!decision.allowed) throw new AccountError("accountId", unlinkRefusal(decision.reason));
    });
    expect(actionErrorMessage(error)).toBe(
      "You cannot remove your only way to sign in. Add another method first.",
    );
  });
});

describe("actionErrorMessage", () => {
  it("uses a 4xx body's message", () => {
    expect(actionErrorMessage({ body: { message: "Session is not fresh" } })).toBe(
      "Session is not fresh",
    );
  });

  it("falls back to a plain sentence, never the status", () => {
    expect(actionErrorMessage({ body: null })).toBe(FALLBACK_ACTION_ERROR);
    expect(actionErrorMessage({ body: "<html>" })).toBe(FALLBACK_ACTION_ERROR);
    expect(actionErrorMessage({ body: { errors: {} } })).toBe(FALLBACK_ACTION_ERROR);
  });
});
