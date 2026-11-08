<script lang="ts">
  import type { Props } from "./index.server";

  let { apiKeyHeader, claims }: Props = $props();
</script>

<h1>Bouncer auth server</h1>
<p>Foundation spike. Login arrives in M1.</p>
<p>API keys travel in <code>{apiKeyHeader}</code>. Token claims: {claims.join(", ")}.</p>
