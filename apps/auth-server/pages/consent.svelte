<script lang="ts">
  import type { Props } from "./consent.server";

  let { clientName, scopes, descriptions, oauthQuery }: Props = $props();
</script>

<main>
  <h1>Allow access?</h1>
  <p><strong>{clientName}</strong> is asking to act for you with these permissions:</p>
  <ul>
    {#each scopes as scope (scope)}
      <li>
        <code>{scope}</code>
        {#if descriptions[scope]}<small>{descriptions[scope]}</small>{/if}
      </li>
    {/each}
  </ul>
  <p>It never gets more than your own role allows.</p>
  <!-- A native form, so the browser follows the redirect back to the app. -->
  <form method="POST" action="/consent?answer">
    <input type="hidden" name="oauthQuery" value={oauthQuery} />
    <button name="decision" value="accept">Allow</button>
    <button name="decision" value="deny">Deny</button>
  </form>
</main>
