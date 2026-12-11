<script lang="ts">
  import { action } from "@void/svelte";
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

<main>
  <p><a href="/account">Back to your account</a></p>
  <h1>API keys</h1>
  <p>
    Scripts and CLIs send a key as <code>Authorization: Bearer bnc_…</code>. A key you own acts
    as you in one organization, and never with more than your current role allows there. An
    organization key belongs to the organization and keeps its permissions whoever leaves.
  </p>

  {#if created}
    <section role="alert">
      <h2>Copy your new key now</h2>
      <p>This is the only time <strong>{created.name}</strong> is shown in full.</p>
      <pre>{created.key}</pre>
      <button onclick={done}>I have copied it</button>
    </section>
  {/if}

  <section>
    <h2>Create a key</h2>
    {#if orgs.length === 0}
      <p>Join an organization first: a key acts within one organization.</p>
    {:else}
      <form onsubmit={create}>
        <fieldset>
          <legend>Owner</legend>
          <label><input type="radio" name="owner" value="user" bind:group={owner} /> Me</label>
          {#if orgs.some((o) => o.canManageKeys)}
            <label>
              <input type="radio" name="owner" value="org" bind:group={owner} /> An organization
            </label>
          {/if}
        </fieldset>
        {#if errors.owner}<p role="alert">{errors.owner}</p>{/if}
        <label>
          Organization
          <select name="organizationId" required bind:value={organizationId}>
            <option value="" disabled>Choose…</option>
            {#each selectable as org (org.id)}
              <option value={org.id}>{org.name} (your role: {org.role})</option>
            {/each}
          </select>
        </label>
        {#if errors.organizationId}<p role="alert">{errors.organizationId}</p>{/if}
        <label>
          Name
          <input name="name" required maxlength="64" bind:value={name} />
        </label>
        {#if errors.name}<p role="alert">{errors.name}</p>{/if}
        <fieldset>
          <legend>Permissions</legend>
          {#if grantable.length === 0}
            <p>Choose an organization to see the permissions you can grant.</p>
          {/if}
          {#each grantable as permission (permission)}
            <label>
              <input type="checkbox" value={permission} bind:group={chosen} />
              <code>{permission}</code>
              {#if descriptions[permission]}<small>{descriptions[permission]}</small>{/if}
            </label>
          {/each}
        </fieldset>
        {#if errors.permissions}<p role="alert">{errors.permissions}</p>{/if}
        <label>
          Expires
          <select name="expiresInDays" bind:value={expiresInDays}>
            <option value="30">In 30 days</option>
            <option value="90">In 90 days</option>
            <option value={String(maxKeyDays)}>In {maxKeyDays} days</option>
            <option value="never">Never</option>
          </select>
        </label>
        {#if errors.expiresInDays}<p role="alert">{errors.expiresInDays}</p>{/if}
        {#if errors.form}<p role="alert">{errors.form}</p>{/if}
        <button disabled={pending || chosen.length === 0}>Create key</button>
      </form>
    {/if}
  </section>

  {#if revokeError}<p role="alert">{revokeError}</p>{/if}

  <section>
    <h2>Your keys</h2>
    {#if userKeys.length === 0}
      <p>You have no keys.</p>
    {:else}
      <ul>
        {#each userKeys as key (key.id)}
          <li>
            <strong>{key.name}</strong> <code>{key.start}…</code> in {orgName(key.orgId)}:
            {key.permissions.join(", ")}. Created {key.createdAt}{key.expiresAt
              ? `, expires ${key.expiresAt}`
              : ", never expires"}{key.lastUsedAt ? `, last used ${key.lastUsedAt}` : ""}.
            <button onclick={() => revoke(key.id)}>Revoke</button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if orgs.some((o) => o.canManageKeys)}
    <section>
      <h2>Organization keys</h2>
      {#if orgKeys.length === 0}
        <p>No organization keys.</p>
      {:else}
        <ul>
          {#each orgKeys as key (key.id)}
            <li>
              <strong>{key.name}</strong> <code>{key.start}…</code> for {orgName(key.orgId)}:
              {key.permissions.join(", ")}. Created {key.createdAt}{key.expiresAt
                ? `, expires ${key.expiresAt}`
                : ", never expires"}{key.lastUsedAt ? `, last used ${key.lastUsedAt}` : ""}.
              <button onclick={() => revoke(key.id)}>Revoke</button>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}

  <section>
    <h2>Recent key activity</h2>
    {#if activity.length === 0}
      <p>Nothing yet.</p>
    {:else}
      <ul>
        {#each activity as entry, index (index)}
          <li>
            {entry.createdAt}: {entry.action === "api_key.create" ? "created" : "revoked"}
            {String(entry.detail.owner ?? "")} key "{String(entry.detail.name ?? "")}"
            {entry.orgId ? `in ${orgName(entry.orgId)}` : ""}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</main>
