<script lang="ts">
  import { Alert, Button, Card, Field, Input, PageHeader, Textarea } from "@kiffcollective/ui";
  import { action } from "@void/svelte";
  import AppShell from "../client/AppShell.svelte";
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

<AppShell current="/clients">
  <PageHeader
    title="OAuth clients"
    breadcrumbs={[{ label: "Your account", href: "/account" }, { label: "OAuth clients" }]}
  />
  <p>
    Issuer <code>{issuer}</code>. Discovery at
    <code>{issuer}/.well-known/openid-configuration</code>. Clients must name the app they call as
    <code>resource</code>, or they get no usable token.
  </p>

  {#if created}
    <section class="kiff-card" role="alert">
      <h2>Copy the client secret now</h2>
      <p>This is the only time the secret for <strong>{created.name}</strong> is shown.</p>
      <p>Client ID: <code>{created.clientId}</code></p>
      <pre>{created.clientSecret}</pre>
      <Button variant="primary" onclick={done}>I have copied it</Button>
    </section>
  {/if}

  <Card title="Create a client" level={2}>
    {#if resources.length === 0}
      <Alert variant="danger">
        No apps accept tokens yet. Set <code>AUTH_OAUTH_RESOURCES</code> on this server first.
      </Alert>
    {:else}
      <form class="form" onsubmit={create}>
        <fieldset>
          <legend>Kind</legend>
          <label class="kiff-check">
            <input type="radio" name="kind" value="web" bind:group={kind} />
            <span>Web app (people sign in)</span>
          </label>
          <label class="kiff-check">
            <input type="radio" name="kind" value="machine" bind:group={kind} />
            <span>Machine (client credentials, no person)</span>
          </label>
        </fieldset>
        <Field label="Name">
          <Input name="name" required maxlength="100" bind:value={name} />
        </Field>
        {#if errors.name}<Alert variant="danger">{errors.name}</Alert>{/if}
        {#if kind === "web"}
          <Field label="Redirect URIs (one per line)">
            <Textarea name="redirectUris" rows={3} bind:value={redirectUris} />
          </Field>
          {#if errors.redirectUris}<Alert variant="danger">{errors.redirectUris}</Alert>{/if}
          <label class="kiff-check">
            <input type="checkbox" bind:checked={firstParty} />
            <span>First-party app: skip the consent screen</span>
          </label>
        {/if}
        <fieldset>
          <legend>Apps it may call</legend>
          {#each resources as resource (resource)}
            <label class="kiff-check">
              <input type="checkbox" value={resource} bind:group={chosenResources} />
              <span><code>{resource}</code></span>
            </label>
          {/each}
        </fieldset>
        {#if errors.resources}<Alert variant="danger">{errors.resources}</Alert>{/if}
        <fieldset>
          <legend>{kind === "machine" ? "Scopes it gets" : "Scopes it may ask for"}</legend>
          {#each scopeChoices as scope (scope)}
            <label class="kiff-check">
              <input type="checkbox" value={scope} bind:group={chosenScopes} />
              <span><code>{scope}</code></span>
            </label>
          {/each}
        </fieldset>
        {#if errors.scopes}<Alert variant="danger">{errors.scopes}</Alert>{/if}
        {#if errors.form}<Alert variant="danger">{errors.form}</Alert>{/if}
        <Button type="submit" variant="primary" disabled={pending}>Create client</Button>
      </form>
    {/if}
  </Card>

  {#if removeError}<Alert variant="danger">{removeError}</Alert>{/if}

  <Card title="Clients" level={2}>
    {#if clients.length === 0}
      <p>No clients yet.</p>
    {:else}
      <ul class="rows">
        {#each clients as client (client.clientId)}
          <li>
            <div>
              <strong>{client.name}</strong> ({client.kind}{client.firstParty
                ? ", first-party"
                : ""}) <code>{client.clientId}</code>: {client.scopes.join(", ")}
              {#if client.redirectUris.length > 0}
                <br />Redirects: {client.redirectUris.join(", ")}
              {/if}
            </div>
            <Button variant="danger" size="sm" onclick={() => remove(client.clientId)}>
              Delete
            </Button>
          </li>
        {/each}
      </ul>
    {/if}
  </Card>
</AppShell>
