<script lang="ts">
  import { action, Form, useForm } from "@void/svelte";
  import type { Props } from "./account.server";

  let {
    user,
    organizations,
    invitationsForMe,
    canCreateOrganization,
    setupTokenStillSet,
    signUpUrl,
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
    acceptError = result.ok ? null : result.error.message;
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
