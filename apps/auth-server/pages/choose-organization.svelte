<script lang="ts">
  import { Button } from "@kiffcollective/ui";
  import AuthCard from "../client/AuthCard.svelte";
  import type { Props } from "./choose-organization.server";

  let { oauthQuery, organizations }: Props = $props();
</script>

<AuthCard title="Choose an organization">
  <p>
    The app that sent you here will act for you in one organization. Its permissions are whatever
    your role there allows.
  </p>
  <!-- A native form, so the browser follows the redirect back to the consent page. -->
  {#each organizations as organization (organization.id)}
    <form class="form" method="POST" action="/choose-organization?choose">
      <input type="hidden" name="oauthQuery" value={oauthQuery} />
      <input type="hidden" name="organizationId" value={organization.id} />
      <Button type="submit">Act for {organization.name}</Button>
    </form>
  {/each}
</AuthCard>
