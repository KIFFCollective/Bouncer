// The message a page shows when a page action is refused. Imports nothing, so pages can
// use it in the browser and tests can call it directly.
//
// A refused action reaches the page as Void's `VoidActionError`. Its `message` is only
// "HTTP <status>"; the server's own words are in `body`: field errors from a
// `ValidationError` (422) as `{ errors: { field: message } }`, or `{ message }` from other
// 4xx responses.

/** Shown when the refusal carries no message of its own. */
export const FALLBACK_ACTION_ERROR = "That did not work. Reload the page and try again.";

/** The server's plain message for a refused page action. */
export function actionErrorMessage(error: { readonly body?: unknown }): string {
  const body = error.body;
  if (typeof body !== "object" || body === null) return FALLBACK_ACTION_ERROR;
  if ("errors" in body && typeof body.errors === "object" && body.errors !== null) {
    const first = Object.values(body.errors).find(
      (value): value is string => typeof value === "string" && value !== "",
    );
    if (first !== undefined) return first;
  }
  if ("message" in body && typeof body.message === "string" && body.message !== "") {
    return body.message;
  }
  return FALLBACK_ACTION_ERROR;
}
