<script lang="ts">
  import type { Snippet } from "svelte";
  import "@kiffcollective/ui/css";
  import "../client/landing.css";

  let { children }: { children: Snippet } = $props();
</script>

{@render children()}
