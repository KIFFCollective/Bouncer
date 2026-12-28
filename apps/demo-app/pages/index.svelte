<script lang="ts">
  import { Form, useForm } from "@void/svelte";
  import type { Props } from "./index.server";

  let { principal, error, canWrite, loginUrl }: Props = $props();

  const form = useForm("/?save", { note: "" });
</script>

<main>
  <h1>Bouncer demo app</h1>

  {#if principal}
    <p>
      Signed in as <strong>{principal.name ?? principal.id}</strong> through the shared session. The
      kit returned this principal:
    </p>
    <pre>{JSON.stringify(principal, null, 2)}</pre>

    <h2>Save a note</h2>
    <p>
      Needs <code>demo:write</code>, which owners and admins have. You
      {canWrite ? "have" : "do not have"} it.
    </p>
    <Form {form}>
      <label>
        Note
        <input name="note" required maxlength="200" bind:value={form.data.note} />
      </label>
      {#if form.errors.note}<p role="alert">{form.errors.note}</p>{/if}
      <button disabled={form.pending}>Save</button>
    </Form>
  {:else}
    {#if error}
      <p role="alert">The kit refused the credential: <code>{error}</code>.</p>
    {/if}
    <p>Not signed in. <a href={loginUrl}>Sign in on the auth server</a>, then come back.</p>
  {/if}

  <p>
    API: <code>GET /api/whoami</code> needs <code>demo:read</code>;
    <code>POST /api/notes</code> needs <code>demo:write</code> and a same-origin request.
  </p>
</main>
