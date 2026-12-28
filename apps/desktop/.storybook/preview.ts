import { TooltipProvider } from "@buildkitgg/shadcn"
import { basePreview } from "@buildkitgg/storybook-config/preview"
import addonA11y from "@storybook/addon-a11y"
import { definePreview } from "@storybook/react-vite"
import { createElement } from "react"
import { configure } from "storybook/test"
import { setPreferences } from "../src/renderer/chrome/preferences.ts"
import { installClassMerger } from "../src/renderer/class-merger.ts"
import { ShowWrites } from "../src/renderer/inspector/controls/playground.tsx"
import { resetWindowStores } from "../src/renderer/store.ts"
import { restore } from "../src/renderer/stories/fixtures.tsx"
import { installHost } from "../src/renderer/stories/host.ts"
import { startTheme } from "../src/renderer/theme.ts"
// The app's own stylesheets, in the order its entry loads them.
import "tldraw/tldraw.css"
import "../src/renderer/styles.css"
import { a11yRules } from "./a11y-rules.ts"

// Stories run against a stand-in for the desktop host, follow the app's theme and merge classes as the app does.
installHost()

startTheme()

installClassMerger()

// findBy and waitFor wait up to 5 seconds rather than 1, since the whole app draws slowly on a busy machine.
configure({ asyncUtilTimeout: 5000 })

// The first story starts as a new window does, as `restore` has every later one start: every window-wide store at its
// first value, panels and preferences at their defaults rather than as this browser last saved them.
resetWindowStores()

// Buildkit's base preview matches color and date controls by argument name (PAR-730). Its own definePreview names no
// addons, and a preview runs only the ones it names, whatever main.ts loads, so this one is Storybook's.
export default definePreview({
  addons: [addonA11y()],
  parameters: {
    ...basePreview.parameters,
    layout: "fullscreen",
    a11y: {
      // An accessibility problem fails the story's test (vitest.config.ts).
      test: "error",
      config: { rules: a11yRules }
    }
  },
  // The app's chrome comes in light and dark, dark by default; designs choose their own theme through their modes.
  globalTypes: {
    theme: {
      description: "The app's theme",
      toolbar: {
        title: "Theme",
        icon: "mirror",
        items: [
          { value: "dark", title: "Dark" },
          { value: "light", title: "Light" }
        ],
        dynamicTitle: true
      }
    }
  },
  initialGlobals: { theme: "dark" },
  // Whatever a story changed for itself is put back when it ends.
  beforeEach: () => restore,
  decorators: [
    (Story, context) => {
      // Set as the person would in Preferences, so everything that follows the theme, toasts among them, does here too.
      setPreferences({ theme: context.globals.theme === "light" ? "light" : "dark" })

      // Tooltips need a provider, which the app puts around everything.
      return createElement(TooltipProvider, null, Story())
    },
    // A control's Demo story shows what it writes beside it; the rest show the control alone.
    (Story, { parameters }) => createElement(ShowWrites, { value: parameters.demo === true }, Story())
  ]
})
