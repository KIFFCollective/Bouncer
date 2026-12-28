<script lang="ts">
  import { Alert, Button, Field, Input } from "@kiffcollective/ui";
  import { Form, useForm } from "@void/svelte";
  import AuthCard from "../client/AuthCard.svelte";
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

<AuthCard title="Create your account">
  {#if setup}
    <p>First-time setup. Use the administrator address and the setup token from the server.</p>
  {:else if invitationId}
    <p>Use the email address your invitation was sent to.</p>
  {:else}
    <p>Sign-up is by invitation. Open the invitation link an administrator gave you.</p>
  {/if}
  {#if handleFailed}
    <Alert variant="danger">That Bluesky handle could not be found. Check it and try again.</Alert>
  {/if}
  {#if instanceFailed}
    <Alert variant="danger">
      That Mastodon server is not one this site accepts, or it could not be reached. Try again
      later.
    </Alert>
  {/if}
  {#if providers.length > 0}
    <!-- Native forms, so the browser follows the redirect to the provider. -->
    {#each providers as provider (provider.id)}
      <form class="form" method="POST" action="/sign-up?outside">
        <input type="hidden" name="provider" value={provider.id} />
        <input type="hidden" name="invitationId" value={invitationId} />
        {#if provider.needsHandle}
          <Field label={`${provider.label} handle`}>
            <Input
              name="handle"
              placeholder="alice.bsky.social"
              autocomplete="username"
              autocapitalize="none"
              spellcheck="false"
              required
            />
          </Field>
        {/if}
        {#if provider.instances.length === 1}
          <input type="hidden" name="instance" value={provider.instances[0]} />
        {:else if provider.instances.length > 1}
          <Field label={`${provider.label} server`}>
            {#snippet children({ id, describedby, invalid })}
              <select
                {id}
                aria-describedby={describedby}
                aria-invalid={invalid || undefined}
                name="instance"
                required
              >
                {#each provider.instances as host (host)}<option value={host}>{host}</option>{/each}
              </select>
            {/snippet}
          </Field>
        {/if}
        <Button type="submit">
          Continue with {provider.label}{provider.instances.length === 1
            ? ` (${provider.instances[0]})`
            : ""}
        </Button>
      </form>
    {/each}
    <p>Or create a password:</p>
  {/if}
  <Form class="form" {form}>
    <input type="hidden" name="invitationId" value={form.data.invitationId} />
    <Field label="Name">
      <Input name="name" autocomplete="name" required bind:value={form.data.name} />
    </Field>
    {#if form.errors.name}<Alert variant="danger">{form.errors.name}</Alert>{/if}
    <Field label="Email">
      <Input type="email" name="email" autocomplete="email" required bind:value={form.data.email} />
    </Field>
    {#if form.errors.email}<Alert variant="danger">{form.errors.email}</Alert>{/if}
    <Field label="Password (at least 8 characters)">
      <Input
        type="password"
        name="password"
        autocomplete="new-password"
        minlength="8"
        required
        bind:value={form.data.password}
      />
    </Field>
    {#if form.errors.password}<Alert variant="danger">{form.errors.password}</Alert>{/if}
    {#if setup}
      <Field label="Setup token">
        <Input
          type="password"
          name="setupToken"
          autocomplete="off"
          required
          bind:value={form.data.setupToken}
        />
      </Field>
      {#if form.errors.setupToken}<Alert variant="danger">{form.errors.setupToken}</Alert>{/if}
    {/if}
    <Button type="submit" variant="primary" disabled={form.pending}>Create account</Button>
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
</AuthCard>
