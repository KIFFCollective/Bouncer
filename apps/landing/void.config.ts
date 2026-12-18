import { defineConfig } from "void/config";

export default defineConfig({
  head: {
    // Screen readers pick their pronunciation from the page language.
    htmlAttrs: { lang: "en" },
    meta: [
      // Without this, phones show a shrunken desktop page.
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "color-scheme", content: "light dark" },
      {
        name: "description",
        content:
          "Bouncer is shared sign-in and API access for apps on Cloudflare Workers. Pre-release, MIT licensed.",
      },
    ],
  },
  worker: {
    compatibility_date: "2026-02-24",
  },
  // The domain belongs to the KIFF Collective deployment. Change it before you deploy a copy
  // (README, "Deploy").
  cloudflare: {
    workers_dev: true,
    preview_urls: true,
    routes: [{ pattern: "bouncer.kiff.website", custom_domain: true }],
  },
});
