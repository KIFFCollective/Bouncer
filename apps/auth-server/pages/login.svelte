<script lang="ts">
  import { Alert, Button, Field, Input } from "@kiffcollective/ui";
  import { Form, useForm } from "@void/svelte";
  import AuthCard from "../client/AuthCard.svelte";
  import type { Props } from "./login.server";

  let {
    oauthQuery,
    failed,
    outsideFailed,
    handleFailed,
    instanceFailed,
    providers,
    invitationId,
  }: Props = $props();

  // The invitation id is fixed for this page, so reading the initial prop is intended.
  // svelte-ignore state_referenced_locally
  const form = useForm("/login", { email: "", password: "", invitationId: invitationId ?? "" });
</script>

<AuthCard title="Sign in">
  {#if oauthQuery}
    <p>Sign in to continue to the app that sent you here.</p>
    {#if failed}<Alert variant="danger">Email or password is incorrect.</Alert>{/if}
    {#if outsideFailed}
      <Alert variant="danger">
        That sign-in did not work. Use a method already linked to your account.
      </Alert>
    {/if}
    {#if handleFailed}
      <Alert variant="danger">
        That Bluesky handle could not be found. Check it and try again.
      </Alert>
    {/if}
    {#if instanceFailed}
      <Alert variant="danger">
        That Mastodon server is not one this site accepts, or it could not be reached. Try again
        later.
      </Alert>
    {/if}
    {#if providers.length > 0}
      <!-- Native forms, so the browser follows the redirect to the provider and, with
           the query stashed, back into this authorization (B4). -->
      {#each providers as provider (provider.id)}
        <form class="form" method="POST" action="/login?outside">
          <input type="hidden" name="provider" value={provider.id} />
          <input type="hidden" name="oauthQuery" value={oauthQuery} />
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
                  {#each provider.instances as host (host)}
                    <option value={host}>{host}</option>
                  {/each}
                </select>
              {/snippet}
            </Field>
          {/if}
          <Button type="submit">
            Sign in with {provider.label}{provider.instances.length === 1
              ? ` (${provider.instances[0]})`
              : ""}
          </Button>
        </form>
      {/each}
      <p>Or with your email and password:</p>
    {/if}
    <!-- A native form, so the browser follows the redirect back to the app. -->
    <form class="form" method="POST" action="/login?authorize">
      <input type="hidden" name="oauthQuery" value={oauthQuery} />
      <Field label="Email">
        <Input type="email" name="email" autocomplete="email" required />
      </Field>
      <Field label="Password">
        <Input type="password" name="password" autocomplete="current-password" required />
      </Field>
      <Button type="submit" variant="primary">Sign in</Button>
    </form>
  {:else}
    {#if handleFailed}
      <Alert variant="danger">
        That Bluesky handle could not be found. Check it and try again.
      </Alert>
    {:else if instanceFailed}
      <Alert variant="danger">
        That Mastodon server is not one this site accepts, or it could not be reached. Try again
        later.
      </Alert>
    {:else if outsideFailed}
      <Alert variant="danger">
        That sign-in did not work. Use a method already linked to your account, or open your
        invitation link again.
      </Alert>
    {/if}
    {#if invitationId}
      <p>Sign in to accept your invitation.</p>
    {/if}
    {#if providers.length > 0}
      <!-- Native forms, so the browser follows the redirect to the provider. -->
      {#each providers as provider (provider.id)}
        <form class="form" method="POST" action="/login?outside">
          <input type="hidden" name="provider" value={provider.id} />
          <input type="hidden" name="invitationId" value={invitationId ?? ""} />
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
                  {#each provider.instances as host (host)}
                    <option value={host}>{host}</option>
                  {/each}
                </select>
              {/snippet}
            </Field>
          {/if}
          <Button type="submit">
            Sign in with {provider.label}{provider.instances.length === 1
              ? ` (${provider.instances[0]})`
              : ""}
          </Button>
        </form>
      {/each}
      <p>Or with your email and password:</p>
    {/if}
    <Form class="form" {form}>
      <input type="hidden" name="invitationId" value={form.data.invitationId} />
      <Field label="Email">
        <Input
          type="email"
          name="email"
          autocomplete="email"
          required
          bind:value={form.data.email}
        />
      </Field>
      {#if form.errors.email}<Alert variant="danger">{form.errors.email}</Alert>{/if}
      <Field label="Password">
        <Input
          type="password"
          name="password"
          autocomplete="current-password"
          required
          bind:value={form.data.password}
        />
      </Field>
      <Button type="submit" variant="primary" disabled={form.pending}>Sign in</Button>
    </Form>
    <p>Invited? <a href="/sign-up">Create your account</a>.</p>
  {/if}
</AuthCard>
