<script lang="ts">
  import type { Props } from "./choose-organization.server";

  let { oauthQuery, organizations }: Props = $props();
</script>

<main>
  <h1>Choose an organization</h1>
  <p>The app that sent you here will act for you in one organization. Its permissions are
    whatever your role there allows.</p>
  <!-- A native form, so the browser follows the redirect back to the consent page. -->
  {#each organizations as organization (organization.id)}
    <form method="POST" action="/choose-organization?choose">
      <input type="hidden" name="oauthQuery" value={oauthQuery} />
      <input type="hidden" name="organizationId" value={organization.id} />
      <button>Act for {organization.name}</button>
    </form>
  {/each}
</main>
