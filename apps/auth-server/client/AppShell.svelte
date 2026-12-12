<!-- The frame of the signed-in pages: a top bar and one column. -->
<script lang="ts">
  import { Navbar } from "@kiffcollective/ui";
  import type { Snippet } from "svelte";
  import { BRAND_NAME } from "./brand.ts";

  let { current, children }: { current: string; children: Snippet } = $props();

  // Pages everyone signed in may open. The account page links to the rest.
  const links = [
    { href: "/account", label: "Account" },
    { href: "/keys", label: "API keys" },
  ];
</script>

<Navbar brandHref="/account" {links} {current}>
  {#snippet brand()}<span class="brand">{BRAND_NAME}</span>{/snippet}
</Navbar>
<main class="kiff-container kiff-container--narrow page kiff-stack">
  {@render children()}
</main>
