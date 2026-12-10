// The operator page: assign plans, adjust balances and read the audit trail.
import { defineHandler, type InferProps } from "void";
import { ValidationError } from "void/handler";
import { env } from "void/env";
import { getKit } from "../server/kit.ts";
import { catalog } from "../server/plans.ts";
import { database, usageContext } from "../server/runtime.ts";
import { adjustBody, assignBody, clientBody, orgId, removeClientBody } from "../server/schemas.ts";
import { getAllowances } from "../server/services/balances.ts";
import { listClients, registerClient, removeClient } from "../server/services/clients.ts";
import { adjustBalance, assignPlan, isOperator, recentAudit } from "../server/services/operator.ts";
import { UsageError } from "../server/services/usage.ts";

export type Props = InferProps<typeof loader>;

/**
 * Who is signed in, and whether they are the operator. A signed-in browser only: no API
 * key or token can assign plans. `billing:manage` is not enough, because every
 * organization owner holds it for their own organization. The kit also checks the Origin
 * of cookie writes (D14).
 */
async function visitor(request: Request) {
  const { principal } = await getKit().authenticate(request);
  const userId = principal?.credentialKind === "session" ? principal.id : null;
  const operator = userId !== null && isOperator(env.BILLING_OPERATOR_IDS, userId);
  return { userId, operator };
}

export const loader = defineHandler(async (c) => {
  const { userId, operator } = await visitor(c.req.raw);
  const org = orgId.safeParse(c.req.query("org"));
  const shown = operator && org.success ? org.data : null;
  const context = usageContext();
  return {
    userId,
    operator,
    loginUrl: new URL("/login", env.BOUNCER_AUTH_URL).href,
    plans: operator ? Object.entries(catalog.plans).map(([id, p]) => ({ id, name: p.name })) : [],
    meters: operator ? Object.keys(catalog.meters) : [],
    orgId: shown,
    view:
      shown === null ? null : await getAllowances(context.db, context.catalog, shown, context.now),
    clients: operator ? await listClients(database()) : [],
    audit: operator ? await recentAudit(database()) : [],
    // One adjustment per page load, however often the form is submitted.
    adjustKey: crypto.randomUUID(),
  };
});

async function asOperator(request: Request, run: (userId: string) => Promise<void>) {
  const { userId, operator } = await visitor(request);
  if (userId === null || !operator) {
    throw new ValidationError({ form: "Only the operator can do this." });
  }
  try {
    await run(userId);
  } catch (error) {
    if (error instanceof UsageError) throw new ValidationError({ form: error.code });
    throw error;
  }
}

export const actions = {
  register: defineHandler.withValidator({ body: clientBody })(async (c, { body }) => {
    await asOperator(c.req.raw, (userId) => registerClient(usageContext(), userId, body));
    return { saved: true };
  }),
  unregister: defineHandler.withValidator({ body: removeClientBody })(async (c, { body }) => {
    await asOperator(c.req.raw, (userId) => removeClient(usageContext(), userId, body.clientId));
    return { saved: true };
  }),
  assign: defineHandler.withValidator({ body: assignBody })(async (c, { body }) => {
    await asOperator(c.req.raw, (userId) => assignPlan(usageContext(), userId, body));
    return { saved: true };
  }),
  adjust: defineHandler.withValidator({ body: adjustBody })(async (c, { body }) => {
    await asOperator(c.req.raw, (userId) => adjustBalance(usageContext(), userId, body));
    return { saved: true };
  }),
};
