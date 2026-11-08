<script lang="ts">
  import type { Props } from "./index.server";

  let { authUrl }: Props = $props();
</script>

<h1>Bouncer demo app</h1>
<p>Foundation spike. The kit loaded and would talk to <code>{authUrl}</code>.</p>
