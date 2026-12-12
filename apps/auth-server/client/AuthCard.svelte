<!-- The frame of the pages a person sees on the way in: sign-in, sign-up and consent. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { BRAND_NAME } from "./brand.ts";

  let { title, children }: { title: string; children: Snippet } = $props();
</script>

<main class="kiff-container auth kiff-stack">
  <p class="brand kiff-text-center">{BRAND_NAME}</p>
  <div class="kiff-card">
    <h1>{title}</h1>
    {@render children()}
  </div>
</main>
