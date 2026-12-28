<script lang="ts">
  import { Alert, Button, Card, Field, Input, PageHeader } from "@kiffcollective/ui";
  import { action } from "@void/svelte";
  import AppShell from "../client/AppShell.svelte";
  import type { Props } from "./keys.server";

  let { orgs, userKeys, orgKeys, activity, maxKeyDays, descriptions }: Props = $props();

  type Owner = "user" | "org";

  let owner = $state<Owner>("user");
  let organizationId = $state("");
  let name = $state("");
  let chosen = $state<string[]>([]);
  let expiresInDays = $state<string>("90");
  let errors = $state<Record<string, string>>({});
  let pending = $state(false);
  let created = $state<{ name: string; key: string } | null>(null);
  let revokeError = $state<string | null>(null);

  const orgName = (id: string | null) => orgs.find((o) => o.id === id)?.name ?? "no organization";
  const selectable = $derived(owner === "org" ? orgs.filter((o) => o.canManageKeys) : orgs);
  const grantable = $derived(orgs.find((o) => o.id === organizationId)?.grantable ?? []);

  $effect(() => {
    // Drop permissions the chosen organization does not allow.
    const allowed = new Set(grantable);
    if (chosen.some((p) => !allowed.has(p))) chosen = chosen.filter((p) => allowed.has(p));
  });

  async function create(event: SubmitEvent) {
    event.preventDefault();
    pending = true;
    errors = {};
    try {
      const response = await fetch("/api/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          owner,
          organizationId,
          name,
          permissions: chosen,
          expiresInDays: expiresInDays === "never" ? null : Number(expiresInDays),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        key?: string;
        name?: string;
        errors?: Record<string, string>;
      };
      if (response.status === 201 && body.key !== undefined) {
        created = { name: body.name ?? name, key: body.key };
        name = "";
        chosen = [];
      } else {
        errors = body.errors ?? { form: "The key could not be created." };
      }
    } finally {
      pending = false;
    }
  }

  async function done() {
    created = null;
    // Reload so the new key appears in the list. The full key is gone after this.
    window.location.reload();
  }

  async function revoke(keyId: string) {
    const result = await action("/keys?revoke", { data: { keyId } });
    revokeError = result.ok ? null : result.error.message;
  }
</script>

<AppShell current="/keys">
  <PageHeader title="API keys" />
  <p>
    Scripts and CLIs send a key as <code>Authorization: Bearer bnc_…</code>. A key you own acts as
    you in one organization, and never with more than your current role allows there. An
    organization key belongs to the organization and keeps its permissions whoever leaves.
  </p>

  {#if created}
    <section class="kiff-card" role="alert">
      <h2>Copy your new key now</h2>
      <p>This is the only time <strong>{created.name}</strong> is shown in full.</p>
      <pre>{created.key}</pre>
      <Button variant="primary" onclick={done}>I have copied it</Button>
    </section>
  {/if}

  <Card title="Create a key" level={2}>
    {#if orgs.length === 0}
      <p>Join an organization first: a key acts within one organization.</p>
    {:else}
      <form class="form" onsubmit={create}>
        <fieldset>
          <legend>Owner</legend>
          <label class="kiff-check">
            <input type="radio" name="owner" value="user" bind:group={owner} /> <span>Me</span>
          </label>
          {#if orgs.some((o) => o.canManageKeys)}
            <label class="kiff-check">
              <input type="radio" name="owner" value="org" bind:group={owner} />
              <span>An organization</span>
            </label>
          {/if}
        </fieldset>
        {#if errors.owner}<Alert variant="danger">{errors.owner}</Alert>{/if}
        <Field label="Organization">
          {#snippet children({ id, describedby, invalid })}
            <select
              {id}
              aria-describedby={describedby}
              aria-invalid={invalid || undefined}
              name="organizationId"
              required
              bind:value={organizationId}
            >
              <option value="" disabled>Choose…</option>
              {#each selectable as org (org.id)}
                <option value={org.id}>{org.name} (your role: {org.role})</option>
              {/each}
            </select>
          {/snippet}
        </Field>
        {#if errors.organizationId}<Alert variant="danger">{errors.organizationId}</Alert>{/if}
        <Field label="Name">
          <Input name="name" required maxlength="64" bind:value={name} />
        </Field>
        {#if errors.name}<Alert variant="danger">{errors.name}</Alert>{/if}
        <fieldset>
          <legend>Permissions</legend>
          {#if grantable.length === 0}
            <p>Choose an organization to see the permissions you can grant.</p>
          {/if}
          {#each grantable as permission (permission)}
            <label class="kiff-check">
              <input type="checkbox" value={permission} bind:group={chosen} />
              <span>
                <code>{permission}</code>
                {#if descriptions[permission]}<small>{descriptions[permission]}</small>{/if}
              </span>
            </label>
          {/each}
        </fieldset>
        {#if errors.permissions}<Alert variant="danger">{errors.permissions}</Alert>{/if}
        <Field label="Expires">
          {#snippet children({ id, describedby, invalid })}
            <select
              {id}
              aria-describedby={describedby}
              aria-invalid={invalid || undefined}
              name="expiresInDays"
              bind:value={expiresInDays}
            >
              <option value="30">In 30 days</option>
              <option value="90">In 90 days</option>
              <option value={String(maxKeyDays)}>In {maxKeyDays} days</option>
              <option value="never">Never</option>
            </select>
          {/snippet}
        </Field>
        {#if errors.expiresInDays}<Alert variant="danger">{errors.expiresInDays}</Alert>{/if}
        {#if errors.form}<Alert variant="danger">{errors.form}</Alert>{/if}
        <Button type="submit" variant="primary" disabled={pending || chosen.length === 0}>
          Create key
        </Button>
      </form>
    {/if}
  </Card>

  {#if revokeError}<Alert variant="danger">{revokeError}</Alert>{/if}

  <Card title="Your keys" level={2}>
    {#if userKeys.length === 0}
      <p>You have no keys.</p>
    {:else}
      <ul class="rows">
        {#each userKeys as key (key.id)}
          <li>
            <div>
              <strong>{key.name}</strong> <code>{key.start}…</code> in {orgName(key.orgId)}:
              {key.permissions.join(", ")}. Created {key.createdAt}{key.expiresAt
                ? `, expires ${key.expiresAt}`
                : ", never expires"}{key.lastUsedAt ? `, last used ${key.lastUsedAt}` : ""}.
            </div>
            <Button variant="danger" size="sm" onclick={() => revoke(key.id)}>Revoke</Button>
          </li>
        {/each}
      </ul>
    {/if}
  </Card>

  {#if orgs.some((o) => o.canManageKeys)}
    <Card title="Organization keys" level={2}>
      {#if orgKeys.length === 0}
        <p>No organization keys.</p>
      {:else}
        <ul class="rows">
          {#each orgKeys as key (key.id)}
            <li>
              <div>
                <strong>{key.name}</strong> <code>{key.start}…</code> for {orgName(key.orgId)}:
                {key.permissions.join(", ")}. Created {key.createdAt}{key.expiresAt
                  ? `, expires ${key.expiresAt}`
                  : ", never expires"}{key.lastUsedAt ? `, last used ${key.lastUsedAt}` : ""}.
              </div>
              <Button variant="danger" size="sm" onclick={() => revoke(key.id)}>Revoke</Button>
            </li>
          {/each}
        </ul>
      {/if}
    </Card>
  {/if}

  <Card title="Recent key activity" level={2}>
    {#if activity.length === 0}
      <p>Nothing yet.</p>
    {:else}
      <ul class="rows">
        {#each activity as entry, index (index)}
          <li>
            {entry.createdAt}: {entry.action === "api_key.create" ? "created" : "revoked"}
            {String(entry.detail.owner ?? "")} key "{String(entry.detail.name ?? "")}"
            {entry.orgId ? `in ${orgName(entry.orgId)}` : ""}
          </li>
        {/each}
      </ul>
    {/if}
  </Card>
</AppShell>
