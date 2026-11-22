<script lang="ts">
  import { Form, useForm } from "@void/svelte";
  import type { Props } from "./login.server";

  let { oauthQuery, failed }: Props = $props();

  const form = useForm("/login", { email: "", password: "" });
</script>

<main>
  <h1>Sign in</h1>
  {#if oauthQuery}
    <p>Sign in to continue to the app that sent you here.</p>
    {#if failed}<p role="alert">Email or password is incorrect.</p>{/if}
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
    <Form {form}>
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
