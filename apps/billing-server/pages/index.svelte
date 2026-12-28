<script lang="ts">
  import { Form, useForm } from "@void/svelte";
  import type { Props } from "./index.server";

  let { userId, operator, loginUrl, plans, meters, orgId, view, clients, audit, adjustKey }: Props =
    $props();

  const assign = useForm("/?assign", { orgId: "", planId: "", status: "active" });
  const adjust = useForm("/?adjust", { orgId: "", meter: "", amount: 0, reason: "", key: "" });

  const register = useForm("/?register", { clientId: "", app: "" });
  const unregister = useForm("/?unregister", { clientId: "" });

  $effect(() => {
    adjust.data.key = adjustKey;
  });
</script>

<main>
  <h1>Billing</h1>

  {#if userId === null}
    <p><a href={loginUrl}>Sign in on the auth server</a>, then come back.</p>
  {:else if !operator}
    <p>
      You are not an operator of this server. To make this account one, add
      <code>{userId}</code> to <code>BILLING_OPERATOR_IDS</code>.
    </p>
  {:else}
    <h2>Look up an organization</h2>
    <form method="get" action="/">
      <label>Organization id <input name="org" required value={orgId ?? ""} /></label>
      <button>Show</button>
    </form>

    {#if view}
      <p>Plan: {view.planId ?? "none"} ({view.status ?? "never assigned"})</p>
      <table>
        <thead>
          <tr>
            <th>Meter</th>
            <th>Kind</th>
            <th>Granted</th>
            <th>Adjustments</th>
            <th>Used</th>
            <th>Reserved</th>
            <th>Left</th>
            <th>Resets</th>
          </tr>
        </thead>
        <tbody>
          {#each view.allowances as row (row.meter)}
            <tr>
              <td>{row.meter}</td>
              <td>{row.kind}</td>
              <td>{row.granted ?? "no cap"}</td>
              <td>{row.adjustments}</td>
              <td>{row.used}</td>
              <td>{row.reserved}</td>
              <td>{row.remaining ?? "no cap"}</td>
              <td>{row.resetsAt ?? "never"}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}

    <h2>Assign a plan</h2>
    <Form form={assign}>
      <label>Organization id <input required bind:value={assign.data.orgId} /></label>
      <label>
        Plan
        <select required bind:value={assign.data.planId}>
          {#each plans as plan (plan.id)}<option value={plan.id}>{plan.name}</option>{/each}
        </select>
      </label>
      <label>
        Status
        <select required bind:value={assign.data.status}>
          <option value="active">Active</option>
          <option value="past_due">Past due (7 days of grace)</option>
          <option value="canceled">Canceled</option>
        </select>
      </label>
      {#each Object.values(assign.errors) as message}<p role="alert">{message}</p>{/each}
      <button disabled={assign.pending}>Save plan</button>
    </Form>

    <h2>Adjust a balance</h2>
    <p>A positive amount gives more, a negative amount takes away.</p>
    <Form form={adjust}>
      <label>Organization id <input required bind:value={adjust.data.orgId} /></label>
      <label>
        Meter
        <select required bind:value={adjust.data.meter}>
          {#each meters as meter (meter)}<option value={meter}>{meter}</option>{/each}
        </select>
      </label>
      <label>
        Amount <input type="number" step="1" required bind:value={adjust.data.amount} />
      </label>
      <label>Reason <input required minlength="3" bind:value={adjust.data.reason} /></label>
      {#each Object.values(adjust.errors) as message}<p role="alert">{message}</p>{/each}
      <button disabled={adjust.pending}>Adjust</button>
    </Form>

    <h2>App clients</h2>
    <p>
      A machine client may use only the meters that start with its app's name. One that is not
      listed may use nothing.
    </p>
    <ul>
      {#each clients as client (client.clientId)}
        <li><code>{client.clientId}</code> belongs to <code>{client.app}</code></li>
      {/each}
    </ul>
    <Form form={register}>
      <label>Client id <input required bind:value={register.data.clientId} /></label>
      <label>App <input required bind:value={register.data.app} /></label>
      {#each Object.values(register.errors) as message}<p role="alert">{message}</p>{/each}
      <button disabled={register.pending}>Register client</button>
    </Form>
    <Form form={unregister}>
      <label>Client id <input required bind:value={unregister.data.clientId} /></label>
      {#each Object.values(unregister.errors) as message}<p role="alert">{message}</p>{/each}
      <button disabled={unregister.pending}>Remove client</button>
    </Form>

    <h2>Recent changes</h2>
    <ul>
      {#each audit as event}
        <li>
          {new Date(event.createdAt).toISOString()}: {event.action} {event.orgId ?? ""} by
          {event.actorUserId} <code>{event.detail}</code>
        </li>
      {/each}
    </ul>
  {/if}
</main>
