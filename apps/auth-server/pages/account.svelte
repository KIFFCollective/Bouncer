<script lang="ts">
  import { action, Form, useForm } from "@void/svelte";
  import { actionErrorMessage } from "../server/action-errors";
  import type { Props } from "./account.server";

  let {
    user,
    organizations,
    invitationsForMe,
    canCreateOrganization,
    setupTokenStillSet,
    signUpUrl,
    invitationId,
    signInMethods,
    linkError,
  }: Props = $props();

  const createForm = useForm(
    "/account?createOrganization",
    { name: "", slug: "" },
    { resetOnSuccess: true },
  );
  const inviteForm = useForm(
    "/account?invite",
    { organizationId: "", email: "", role: "member" as "member" | "admin" },
    { resetOnSuccess: true },
  );
  let acceptError = $state<string | null>(null);

  async function accept(invitationId: string) {
    const result = await action("/account?accept", { data: { invitationId } });
    acceptError = result.ok ? null : actionErrorMessage(result.error);
  }

  let unlinkError = $state<string | null>(null);

  async function removeMethod(accountId: string) {
    const result = await action("/account?unlink", { data: { accountId } });
    // The server's own words (D22, D26, a stale session), not Void's "HTTP 422".
    unlinkError = result.ok ? null : actionErrorMessage(result.error);
  }

  async function signOut() {
    await action("/account?signOut");
  }

  function invitationLink(invitationId: string): string {
    return `${signUpUrl}?invitation=${encodeURIComponent(invitationId)}`;
  }

  const invitable = $derived(
    organizations.filter((o) => o.role === "owner" || o.role === "admin"),
  );
</script>

<main>
  <h1>Your account</h1>
  <p>Signed in as <strong>{user.name}</strong> ({user.email}).</p>
  <button onclick={signOut}>Sign out</button>
  <p><a href="/keys">API keys</a> for scripts and CLIs.</p>
  {#if canCreateOrganization}
    <p><a href="/clients">OAuth clients</a> for other apps and services.</p>
  {/if}

  {#if setupTokenStillSet}
    <p role="alert">
      Setup is complete. Remove the <code>AUTH_SETUP_TOKEN</code> secret from this server now; it
      is no longer needed.
    </p>
  {/if}

  {#if invitationsForMe.length > 0}
    <section>
      <h2>Invitations</h2>
      {#if acceptError}<p role="alert">{acceptError}</p>{/if}
      <ul>
        {#each invitationsForMe as invitation (invitation.id)}
          <li>
            Join {invitation.organizationName} as {invitation.role}
            <button onclick={() => accept(invitation.id)}>Accept</button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section>
    <h2>Sign-in methods</h2>
    {#if signInMethods.methods.length < signInMethods.required}
      <p role="alert">
        Organization owners need at least {signInMethods.required} ways to sign in, so losing one
        does not lock you out of the organization. Add another method below.
      </p>
    {/if}
    {#if linkError}<p role="alert">{linkError}</p>{/if}
    {#if unlinkError}<p role="alert">{unlinkError}</p>{/if}
    <ul>
      {#each signInMethods.methods as method (method.id)}
        <li>
          {method.label}
          {#if method.detail}<code>{method.detail}</code>{/if}
          {#if signInMethods.methods.length > 1}
            <button onclick={() => removeMethod(method.id)}>Remove</button>
          {/if}
        </li>
      {/each}
    </ul>
    {#each signInMethods.linkable as provider (provider.id)}
      <!-- Native forms, so the browser follows the redirect to the provider. -->
      <form method="POST" action="/account?link">
        <input type="hidden" name="provider" value={provider.id} />
        <input type="hidden" name="invitationId" value={invitationId ?? ""} />
        {#if provider.needsHandle}
          <label>
            {provider.label} handle
            <input
              name="handle"
              placeholder="alice.bsky.social"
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
        <button>Link {provider.label}{provider.instances.length === 1 ? ` (${provider.instances[0]})` : ""}</button>
      </form>
    {/each}
  </section>

  <section>
    <h2>Organizations</h2>
    {#if organizations.length === 0}
      <p>You are not in any organization yet.</p>
    {:else}
      <ul>
        {#each organizations as organization (organization.id)}
          <li>
            <strong>{organization.name}</strong> ({organization.slug}), your role: {organization.role}
            {#if organization.pendingInvitations.length > 0}
              <ul>
                {#each organization.pendingInvitations as invitation (invitation.id)}
                  <li>
                    Invited {invitation.email} as {invitation.role}, expires {invitation.expiresAt}.
                    Link: <code>{invitationLink(invitation.id)}</code>
                  </li>
                {/each}
              </ul>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if invitable.length > 0}
    <section>
      <h2>Invite someone</h2>
      <p>
        No email is sent. After inviting, send the person the invitation link shown under the
        organization above. They create their account from it with the invited address, then
        accept the invitation on this page. Anyone holding the link can claim that address,
        so share it privately.
      </p>
      <Form form={inviteForm}>
        <label>
          Organization
          <select name="organizationId" required bind:value={inviteForm.data.organizationId}>
            <option value="" disabled>Choose…</option>
            {#each invitable as organization (organization.id)}
              <option value={organization.id}>{organization.name}</option>
            {/each}
          </select>
        </label>
        <label>
          Email
          <input type="email" name="email" required bind:value={inviteForm.data.email} />
        </label>
        {#if inviteForm.errors.email}<p role="alert">{inviteForm.errors.email}</p>{/if}
        <label>
          Role
          <select name="role" bind:value={inviteForm.data.role}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <button disabled={inviteForm.pending}>Invite</button>
      </Form>
    </section>
  {/if}

  {#if canCreateOrganization}
    <section>
      <h2>Create an organization</h2>
      <Form form={createForm}>
        <label>
          Name
          <input name="name" required bind:value={createForm.data.name} />
        </label>
        {#if createForm.errors.name}<p role="alert">{createForm.errors.name}</p>{/if}
        <label>
          Slug
          <input name="slug" required bind:value={createForm.data.slug} />
        </label>
        {#if createForm.errors.slug}<p role="alert">{createForm.errors.slug}</p>{/if}
        <button disabled={createForm.pending}>Create</button>
      </Form>
    </section>
  {/if}
</main>
