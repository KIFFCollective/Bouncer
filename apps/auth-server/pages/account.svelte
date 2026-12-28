<script lang="ts">
  import { Alert, Button, Card, Field, Input, PageHeader } from "@kiffcollective/ui";
  import { action, Form, useForm } from "@void/svelte";
  import AppShell from "../client/AppShell.svelte";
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

  const invitable = $derived(organizations.filter((o) => o.role === "owner" || o.role === "admin"));
</script>

<AppShell current="/account">
  <PageHeader title="Your account">
    {#snippet actions()}<Button onclick={signOut}>Sign out</Button>{/snippet}
  </PageHeader>
  <p>Signed in as <strong>{user.name}</strong> ({user.email}).</p>
  <p><a href="/keys">API keys</a> for scripts and CLIs.</p>
  {#if canCreateOrganization}
    <p><a href="/clients">OAuth clients</a> for other apps and services.</p>
  {/if}

  {#if setupTokenStillSet}
    <Alert variant="danger">
      Setup is complete. Remove the <code>AUTH_SETUP_TOKEN</code> secret from this server now; it is
      no longer needed.
    </Alert>
  {/if}

  {#if invitationsForMe.length > 0}
    <Card title="Invitations" level={2}>
      {#if acceptError}<Alert variant="danger">{acceptError}</Alert>{/if}
      <ul class="rows">
        {#each invitationsForMe as invitation (invitation.id)}
          <li>
            <div>Join {invitation.organizationName} as {invitation.role}</div>
            <Button variant="primary" onclick={() => accept(invitation.id)}>Accept</Button>
          </li>
        {/each}
      </ul>
    </Card>
  {/if}

  <Card title="Sign-in methods" level={2}>
    {#if signInMethods.methods.length < signInMethods.required}
      <Alert variant="danger">
        Organization owners need at least {signInMethods.required} ways to sign in, so losing one
        does not lock you out of the organization. Add another method below.
      </Alert>
    {/if}
    {#if linkError}<Alert variant="danger">{linkError}</Alert>{/if}
    {#if unlinkError}<Alert variant="danger">{unlinkError}</Alert>{/if}
    <ul class="rows">
      {#each signInMethods.methods as method (method.id)}
        <li>
          <div>
            {method.label}
            {#if method.detail}<code>{method.detail}</code>{/if}
          </div>
          {#if signInMethods.methods.length > 1}
            <Button size="sm" onclick={() => removeMethod(method.id)}>Remove</Button>
          {/if}
        </li>
      {/each}
    </ul>
    {#each signInMethods.linkable as provider (provider.id)}
      <!-- Native forms, so the browser follows the redirect to the provider. -->
      <form class="form" method="POST" action="/account?link">
        <input type="hidden" name="provider" value={provider.id} />
        <input type="hidden" name="invitationId" value={invitationId ?? ""} />
        {#if provider.needsHandle}
          <Field label={`${provider.label} handle`}>
            <Input
              name="handle"
              placeholder="alice.bsky.social"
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
          Link {provider.label}{provider.instances.length === 1
            ? ` (${provider.instances[0]})`
            : ""}
        </Button>
      </form>
    {/each}
  </Card>

  <Card title="Organizations" level={2}>
    {#if organizations.length === 0}
      <p>You are not in any organization yet.</p>
    {:else}
      <ul class="rows">
        {#each organizations as organization (organization.id)}
          <li>
            <div>
              <strong>{organization.name}</strong> ({organization.slug}), your role:
              {organization.role}
            </div>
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
  </Card>

  {#if invitable.length > 0}
    <Card title="Invite someone" level={2}>
      <p>
        No email is sent. After inviting, send the person the invitation link shown under the
        organization above. They create their account from it with the invited address, then accept
        the invitation on this page. Anyone holding the link can claim that address, so share it
        privately.
      </p>
      <Form class="form" form={inviteForm}>
        <Field label="Organization">
          {#snippet children({ id, describedby, invalid })}
            <select
              {id}
              aria-describedby={describedby}
              aria-invalid={invalid || undefined}
              name="organizationId"
              required
              bind:value={inviteForm.data.organizationId}
            >
              <option value="" disabled>Choose…</option>
              {#each invitable as organization (organization.id)}
                <option value={organization.id}>{organization.name}</option>
              {/each}
            </select>
          {/snippet}
        </Field>
        <Field label="Email">
          <Input type="email" name="email" required bind:value={inviteForm.data.email} />
        </Field>
        {#if inviteForm.errors.email}<Alert variant="danger">{inviteForm.errors.email}</Alert>{/if}
        <Field label="Role">
          {#snippet children({ id, describedby, invalid })}
            <select
              {id}
              aria-describedby={describedby}
              aria-invalid={invalid || undefined}
              name="role"
              bind:value={inviteForm.data.role}
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
          {/snippet}
        </Field>
        <Button type="submit" variant="primary" disabled={inviteForm.pending}>Invite</Button>
      </Form>
    </Card>
  {/if}

  {#if canCreateOrganization}
    <Card title="Create an organization" level={2}>
      <Form class="form" form={createForm}>
        <Field label="Name">
          <Input name="name" required bind:value={createForm.data.name} />
        </Field>
        {#if createForm.errors.name}<Alert variant="danger">{createForm.errors.name}</Alert>{/if}
        <Field label="Slug">
          <Input name="slug" required bind:value={createForm.data.slug} />
        </Field>
        {#if createForm.errors.slug}<Alert variant="danger">{createForm.errors.slug}</Alert>{/if}
        <Button type="submit" variant="primary" disabled={createForm.pending}>Create</Button>
      </Form>
    </Card>
  {/if}
</AppShell>
