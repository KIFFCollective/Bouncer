<script lang="ts">
  import { action } from "@void/svelte";
  import type { Props } from "./clients.server";

  let { clients, resources, userScopes, appScopes, issuer }: Props = $props();

  let kind = $state<"web" | "machine">("web");
  let name = $state("");
  let redirectUris = $state("");
  let chosenResources = $state<string[]>([]);
  let chosenScopes = $state<string[]>([]);
  let firstParty = $state(false);
  let errors = $state<Record<string, string>>({});
  let pending = $state(false);
  let created = $state<{ name: string; clientId: string; clientSecret: string } | null>(null);
  let removeError = $state<string | null>(null);

  const scopeChoices = $derived(kind === "machine" ? appScopes : userScopes);

  $effect(() => {
    const allowed = new Set(scopeChoices);
    if (chosenScopes.some((s) => !allowed.has(s))) {
      chosenScopes = chosenScopes.filter((s) => allowed.has(s));
    }
  });

  async function create(event: SubmitEvent) {
    event.preventDefault();
    pending = true;
    errors = {};
    try {
      const response = await fetch("/api/clients", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind,
          name,
          redirectUris:
            kind === "web"
              ? redirectUris
                  .split(/\s+/)
                  .map((u) => u.trim())
                  .filter((u) => u !== "")
              : [],
          resources: chosenResources,
          scopes: chosenScopes,
          firstParty: kind === "web" && firstParty,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        clientId?: string;
        clientSecret?: string;
        errors?: Record<string, string>;
      };
      if (response.status === 201 && body.clientId && body.clientSecret) {
        created = { name, clientId: body.clientId, clientSecret: body.clientSecret };
      } else {
        errors = body.errors ?? { form: "The client could not be created." };
      }
    } finally {
      pending = false;
    }
  }

  function done() {
    created = null;
    window.location.reload();
  }

  async function remove(clientId: string) {
    const result = await action("/clients?remove", { data: { clientId } });
    removeError = result.ok ? null : result.error.message;
  }
</script>

<main>
  <p><a href="/account">Back to your account</a></p>
  <h1>OAuth clients</h1>
  <p>
    Issuer <code>{issuer}</code>. Discovery at <code>{issuer}/.well-known/openid-configuration</code>.
    Clients must name the app they call as <code>resource</code>, or they get no usable token.
  </p>

  {#if created}
    <section role="alert">
      <h2>Copy the client secret now</h2>
      <p>This is the only time the secret for <strong>{created.name}</strong> is shown.</p>
      <p>Client ID: <code>{created.clientId}</code></p>
      <pre>{created.clientSecret}</pre>
      <button onclick={done}>I have copied it</button>
    </section>
  {/if}

  <section>
    <h2>Create a client</h2>
    {#if resources.length === 0}
      <p role="alert">
        No apps accept tokens yet. Set <code>AUTH_OAUTH_RESOURCES</code> on this server first.
      </p>
    {:else}
      <form onsubmit={create}>
        <fieldset>
          <legend>Kind</legend>
          <label>
            <input type="radio" name="kind" value="web" bind:group={kind} /> Web app (people sign in)
          </label>
          <label>
            <input type="radio" name="kind" value="machine" bind:group={kind} /> Machine (client
            credentials, no person)
          </label>
        </fieldset>
        <label>
          Name
          <input name="name" required maxlength="100" bind:value={name} />
        </label>
        {#if errors.name}<p role="alert">{errors.name}</p>{/if}
        {#if kind === "web"}
          <label>
            Redirect URIs (one per line)
            <textarea name="redirectUris" rows="3" bind:value={redirectUris}></textarea>
          </label>
          {#if errors.redirectUris}<p role="alert">{errors.redirectUris}</p>{/if}
          <label>
            <input type="checkbox" bind:checked={firstParty} /> First-party app: skip the consent
            screen
          </label>
        {/if}
        <fieldset>
          <legend>Apps it may call</legend>
          {#each resources as resource (resource)}
            <label>
              <input type="checkbox" value={resource} bind:group={chosenResources} />
              <code>{resource}</code>
            </label>
          {/each}
        </fieldset>
        {#if errors.resources}<p role="alert">{errors.resources}</p>{/if}
        <fieldset>
          <legend>{kind === "machine" ? "Scopes it gets" : "Scopes it may ask for"}</legend>
          {#each scopeChoices as scope (scope)}
            <label>
              <input type="checkbox" value={scope} bind:group={chosenScopes} />
              <code>{scope}</code>
            </label>
          {/each}
        </fieldset>
        {#if errors.scopes}<p role="alert">{errors.scopes}</p>{/if}
        {#if errors.form}<p role="alert">{errors.form}</p>{/if}
        <button disabled={pending}>Create client</button>
      </form>
    {/if}
  </section>

  {#if removeError}<p role="alert">{removeError}</p>{/if}

  <section>
    <h2>Clients</h2>
    {#if clients.length === 0}
      <p>No clients yet.</p>
    {:else}
      <ul>
        {#each clients as client (client.clientId)}
          <li>
            <strong>{client.name}</strong> ({client.kind}{client.firstParty
              ? ", first-party"
              : ""}) <code>{client.clientId}</code>: {client.scopes.join(", ")}
            {#if client.redirectUris.length > 0}
              <br />Redirects: {client.redirectUris.join(", ")}
            {/if}
            <button onclick={() => remove(client.clientId)}>Delete</button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</main>
