<script lang="ts">
  import { Form, useForm } from "@void/svelte";

  const form = useForm("/login", { email: "", password: "" });
</script>

<main>
  <h1>Sign in</h1>
  <Form {form}>
    <label>
      Email
      <input type="email" name="email" autocomplete="email" required bind:value={form.data.email} />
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
</main>
