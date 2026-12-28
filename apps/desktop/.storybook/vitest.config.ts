import { storybookTest } from "@storybook/addon-vitest/vitest-plugin"
import { defineConfig } from "vite-plus"
import { playwright } from "vite-plus/test/browser-playwright"
import app from "../vite.config.ts"

/**
 * Every story as a test, in headless Chromium: it renders, its play function passes and axe finds no accessibility
 * problem (preview.ts). They're kept out of `vp run test`, which needs no browser of Playwright's. How to run them is in
 * docs/storybook.md.
 */
export default defineConfig((env) => {
  // Storybook reads the app's config for itself, but the tests start from this one. Its root and port are for the app's
  // own pages, as main.ts says.
  const { plugins = [], resolve, envDir, optimizeDeps } = app(env)

  return {
    envDir,
    resolve,
    optimizeDeps,
    plugins: [...plugins, storybookTest({ configDir: import.meta.dirname })],
    test: {
      name: "stories",
      // A file's first story also loads the app and the example project.
      testTimeout: 90_000,
      setupFiles: [`${import.meta.dirname}/collect-garbage.ts`],
      browser: {
        enabled: true,
        headless: true,
        // The example project is read before the first story opens, which on a machine with nothing cached takes a while.
        connectTimeout: 300_000,
        // Panels and menus come and go at once, so no story clicks on one that's on its way out.
        provider: playwright({
          contextOptions: { reducedMotion: "reduce" },
          // For collect-garbage.ts.
          launchOptions: { args: ["--js-flags=--expose-gc"] }
        }),
        instances: [{ browser: "chromium" }]
      }
    }
  }
})
