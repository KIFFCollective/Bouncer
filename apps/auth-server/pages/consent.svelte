<script lang="ts">
  import type { Props } from "./consent.server";

  let { clientName, redirectUri, scopes, descriptions, oauthQuery }: Props = $props();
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
  {#if redirectUri}
    <!-- An app that registered itself picked its own name, so say where the answer goes. -->
    <p>
      Apps may choose their own name. If you allow, you are sent to
      <code>{redirectUri}</code>. Allow only if you just started this from that app.
    </p>
  {/if}
  <!-- A native form, so the browser follows the redirect back to the app. -->
  <form method="POST" action="/consent?answer">
    <input type="hidden" name="oauthQuery" value={oauthQuery} />
    <button name="decision" value="accept">Allow</button>
    <button name="decision" value="deny">Deny</button>
  </form>
</main>
