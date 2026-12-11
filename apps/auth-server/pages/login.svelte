<script lang="ts">
  import { Form, useForm } from "@void/svelte";
  import type { Props } from "./login.server";

  let { oauthQuery, failed, outsideFailed, handleFailed, instanceFailed, providers, invitationId }: Props =
    $props();

  // The invitation id is fixed for this page, so reading the initial prop is intended.
  // svelte-ignore state_referenced_locally
  const form = useForm("/login", { email: "", password: "", invitationId: invitationId ?? "" });
</script>

<main>
  <h1>Sign in</h1>
  {#if oauthQuery}
    <p>Sign in to continue to the app that sent you here.</p>
    {#if failed}<p role="alert">Email or password is incorrect.</p>{/if}
    {#if outsideFailed}
      <p role="alert">That sign-in did not work. Use a method already linked to your account.</p>
    {/if}
    {#if handleFailed}
      <p role="alert">That Bluesky handle could not be found. Check it and try again.</p>
    {/if}
    {#if instanceFailed}
      <p role="alert">
        That Mastodon server is not one this site accepts, or it could not be reached. Try
        again later.
      </p>
    {/if}
    {#if providers.length > 0}
      <!-- Native forms, so the browser follows the redirect to the provider and, with
           the query stashed, back into this authorization (B4). -->
      {#each providers as provider (provider.id)}
        <form method="POST" action="/login?outside">
          <input type="hidden" name="provider" value={provider.id} />
          <input type="hidden" name="oauthQuery" value={oauthQuery} />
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
          <button>
            Sign in with {provider.label}{provider.instances.length === 1
              ? ` (${provider.instances[0]})`
              : ""}
          </button>
        </form>
      {/each}
      <p>Or with your email and password:</p>
    {/if}
    <!-- A native form, so the browser follows the redirect back to the app. -->
    <form method="POST" action="/login?authorize">
      <input type="hidden" name="oauthQuery" value={oauthQuery} />
      <label>
        Email
        <input type="email" name="email" autocomplete="email" required />
      </label>
      <label>
        Password
        <input type="password" name="password" autocomplete="current-password" required />
      </label>
      <button>Sign in</button>
    </form>
  {:else}
    {#if handleFailed}
      <p role="alert">That Bluesky handle could not be found. Check it and try again.</p>
    {:else if instanceFailed}
      <p role="alert">
        That Mastodon server is not one this site accepts, or it could not be reached. Try again
        later.
      </p>
    {:else if outsideFailed}
      <p role="alert">
        That sign-in did not work. Use a method already linked to your account, or open your
        invitation link again.
      </p>
    {/if}
    {#if invitationId}
      <p>Sign in to accept your invitation.</p>
    {/if}
    {#if providers.length > 0}
      <!-- Native forms, so the browser follows the redirect to the provider. -->
      {#each providers as provider (provider.id)}
        <form method="POST" action="/login?outside">
          <input type="hidden" name="provider" value={provider.id} />
          <input type="hidden" name="invitationId" value={invitationId ?? ""} />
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
          <button>Sign in with {provider.label}{provider.instances.length === 1 ? ` (${provider.instances[0]})` : ""}</button>
        </form>
      {/each}
      <p>Or with your email and password:</p>
    {/if}
    <Form {form}>
      <input type="hidden" name="invitationId" value={form.data.invitationId} />
      <label>
        Email
        <input
          type="email"
          name="email"
          autocomplete="email"
          required
          bind:value={form.data.email}
        />
      </label>
      {#if form.errors.email}<p role="alert">{form.errors.email}</p>{/if}
      <label>
        Password
        <input
          type="password"
          name="password"
          autocomplete="current-password"
          required
          bind:value={form.data.password}
        />
      </label>
      <button disabled={form.pending}>Sign in</button>
    </Form>
    <p>Invited? <a href="/sign-up">Create your account</a>.</p>
  {/if}
</main>
