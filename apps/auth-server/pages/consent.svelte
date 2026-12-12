<script lang="ts">
  import { Alert, Button } from "@kiffcollective/ui";
  import AuthCard from "../client/AuthCard.svelte";
  import type { Props } from "./consent.server";

  let { audiences, anyAudience, clientName, redirectUri, scopes, descriptions, oauthQuery }: Props =
    $props();
</script>

<AuthCard title="Allow access?">
  <p><strong>{clientName}</strong> is asking to act for you.</p>
  <p>
    {#if anyAudience}
      It did not say which app this is for, so it may use the access with any of these:
    {:else}
      The access is for:
    {/if}
  </p>
  <ul class="rows">
    {#each audiences as audience (audience.resource)}
      <li>
        <div>
          {#if audience.name}<strong>{audience.name}</strong>{/if}
          <code>{audience.resource}</code>
        </div>
      </li>
    {/each}
  </ul>
  <p>Permissions:</p>
  <ul class="rows">
    {#each scopes as scope (scope)}
      <li>
        <div>
          <code>{scope}</code>
          {#if descriptions[scope]}<span>{descriptions[scope]}</span>{/if}
        </div>
      </li>
    {/each}
  </ul>
  <p>It never gets more than your own role allows.</p>
  {#if redirectUri}
    <!-- An app that registered itself picked its own name, so say where the answer goes. -->
    <Alert variant="warning">
      Apps may choose their own name. If you allow, you are sent to
      <code>{redirectUri}</code>. Allow only if you just started this from that app.
    </Alert>
  {/if}
  <!-- A native form, so the browser follows the redirect back to the app. -->
  <form class="choices" method="POST" action="/consent?answer">
    <input type="hidden" name="oauthQuery" value={oauthQuery} />
    <Button type="submit" name="decision" value="accept">Allow</Button>
    <Button type="submit" name="decision" value="deny">Deny</Button>
  </form>
</AuthCard>
