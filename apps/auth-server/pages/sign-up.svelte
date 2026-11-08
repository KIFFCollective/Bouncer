<script lang="ts">
  import { Form, useForm } from "@void/svelte";
  import type { Props } from "./sign-up.server";

  let { invitationId }: Props = $props();

  // The invitation id is fixed for this page, so reading the initial prop is intended.
  // svelte-ignore state_referenced_locally
  const form = useForm("/sign-up", { name: "", email: "", password: "", invitationId });
</script>

<main>
  <h1>Create your account</h1>
  {#if invitationId}
    <p>Use the email address your invitation was sent to.</p>
  {:else}
    <p>Sign-up is by invitation. Open the invitation link an administrator gave you.</p>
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
    <button disabled={form.pending}>Create account</button>
  </Form>
  <p>Already have an account? <a href="/login">Sign in</a>.</p>
</main>
