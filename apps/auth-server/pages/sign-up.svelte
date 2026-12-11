<script lang="ts">
  import { Form, useForm } from "@void/svelte";
  import type { Props } from "./sign-up.server";

  let { invitationId, setup, providers, handleFailed, instanceFailed }: Props = $props();

  // The invitation id is fixed for this page, so reading the initial prop is intended.
  // svelte-ignore state_referenced_locally
  const form = useForm("/sign-up", {
    name: "",
    email: "",
    password: "",
    invitationId,
    setupToken: "",
  });
</script>

<main>
  <h1>Create your account</h1>
  {#if setup}
    <p>First-time setup. Use the administrator address and the setup token from the server.</p>
  {:else if invitationId}
    <p>Use the email address your invitation was sent to.</p>
  {:else}
    <p>Sign-up is by invitation. Open the invitation link an administrator gave you.</p>
  {/if}
  {#if handleFailed}
    <p role="alert">That Bluesky handle could not be found. Check it and try again.</p>
  {/if}
  {#if instanceFailed}
    <p role="alert">
      That Mastodon server is not one this site accepts, or it could not be reached. Try again
      later.
    </p>
  {/if}
  {#if providers.length > 0}
    <!-- Native forms, so the browser follows the redirect to the provider. -->
    {#each providers as provider (provider.id)}
      <form method="POST" action="/sign-up?outside">
        <input type="hidden" name="provider" value={provider.id} />
        <input type="hidden" name="invitationId" value={invitationId} />
        {#if provider.needsHandle}
          <label>
            {provider.label} handle
            <input
              name="handle"
              placeholder="alice.bsky.social"
              autocomplete="username"
              autocapitalize="none"
              spellcheck="false"
              required
            />
          </label>
        {/if}
        {#if provider.instances.length === 1}
        <input type="hidden" name="instance" value={provider.instances[0]} />
        {:else if provider.instances.length > 1}
        <label>
          {provider.label} server
          <select name="instance" required>
            {#each provider.instances as host (host)}<option value={host}>{host}</option>{/each}
          </select>
        </label>
        {/if}
        <button>Continue with {provider.label}{provider.instances.length === 1 ? ` (${provider.instances[0]})` : ""}</button>
      </form>
    {/each}
    <p>Or create a password:</p>
  {/if}
  <Form {form}>
    <input type="hidden" name="invitationId" value={form.data.invitationId} />
    <label>
      Name
      <input name="name" autocomplete="name" required bind:value={form.data.name} />
    </label>
    {#if form.errors.name}<p role="alert">{form.errors.name}</p>{/if}
    <label>
      Email
      <input type="email" name="email" autocomplete="email" required bind:value={form.data.email} />
    </label>
    {#if form.errors.email}<p role="alert">{form.errors.email}</p>{/if}
    <label>
      Password (at least 8 characters)
      <input
        type="password"
        name="password"
        autocomplete="new-password"
        minlength="8"
        required
        bind:value={form.data.password}
      />
    </label>
    {#if form.errors.password}<p role="alert">{form.errors.password}</p>{/if}
    {#if setup}
      <label>
        Setup token
        <input
          type="password"
          name="setupToken"
          autocomplete="off"
          required
          bind:value={form.data.setupToken}
        />
      </label>
      {#if form.errors.setupToken}<p role="alert">{form.errors.setupToken}</p>{/if}
    {/if}
    <button disabled={form.pending}>Create account</button>
  </Form>
  {#if invitationId}
    <!-- D27: a person with an account accepts the invitation after signing in. -->
    <p>
      Already have an account?
      <a href={`/login?invitation=${encodeURIComponent(invitationId)}`}>Sign in to accept</a>.
    </p>
  {:else}
    <p>Already have an account? <a href="/login">Sign in</a>.</p>
  {/if}
</main>
