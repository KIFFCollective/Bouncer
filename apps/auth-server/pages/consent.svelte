<script lang="ts">
  import type { Props } from "./consent.server";

  let { audiences, anyAudience, clientName, redirectUri, scopes, descriptions, oauthQuery }: Props =
    $props();
</script>

<main>
  <h1>Allow access?</h1>
  <p><strong>{clientName}</strong> is asking to act for you.</p>
  <p>
    {#if anyAudience}
      It did not say which app this is for, so it may use the access with any of these:
    {:else}
      The access is for:
    {/if}
  </p>
  <ul>
    {#each audiences as audience (audience.resource)}
      <li>
        {#if audience.name}<strong>{audience.name}</strong>{/if}
        <code>{audience.resource}</code>
      </li>
    {/each}
  </ul>
  <p>Permissions:</p>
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
