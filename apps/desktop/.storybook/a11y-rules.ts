/**
 * Where axe's rules don't apply to the app, by rule: each names the elements left out and says why. The rule still
 * checks everything else, in every story. A rule a story breaks on purpose is turned off in that story instead.
 */

interface Exception {
  /** The elements the rule checks by default. Only needed where that isn't every element. */
  checks?: string
  except: string[]
}

const exceptions = {
  // Base UI's focus guards, and toasts waiting behind the first, are hidden and take focus on purpose.
  "aria-hidden-focus": {
    checks: '[aria-hidden="true"]',
    except: ["[data-base-ui-focus-guard]", '[data-slot="toast"]']
  },

  // Buildkit's chip has a × with no name and no way to give it one, and its input's popup may not exist, so nothing
  // says whether it's open.
  "button-name": { checks: "button", except: ['[data-slot="combobox-chip-remove"]'] },
  "aria-required-attr": { checks: "[role]", except: ['[data-slot="combobox-chip-input"]'] },

  // A multiline field with suggestions. ARIA in HTML doesn't list the role for a textarea, and browsers expose it.
  "aria-allowed-role": { checks: "[role]", except: ['textarea[role="combobox"]'] },

  // The Layers tree holds its groups' headings, each with a button that adds to it, between its rows. The command list
  // has no options while it's empty.
  "aria-required-children": { checks: "[role]", except: ['[role="tree"][aria-label="Layers"]', "[cmdk-list]"] },

  // Controls that hold another: dockview's tab with its close button, a slot's row with its actions, a picker's option
  // and a state's thumbnail, each drawing a live component that may be a button itself.
  "nested-interactive": {
    except: [
      ".dv-tab",
      'div[role="button"][data-slot="popover-trigger"]',
      '[role="option"]',
      'button[aria-label$=" state"]',
      'button[aria-label^="Plan card, "]'
    ]
  },

  // A story can show several toasters, and a design on the canvas has its own landmarks, as the person drew them.
  "landmark-unique": {
    checks:
      "[role=banner], [role=complementary], [role=contentinfo], [role=main], [role=navigation], [role=region], [role=search], [role=form], form, footer, header, aside, main, nav, section",
    except: ['[data-slot="toast-viewport"]', "[data-canvas-node]", "[data-canvas-node] *"]
  },

  // Colors that aren't the app's: a library's look in its own tokens, and samples of text whose contrast is too low.
  // Then what fades because it can't be used or does nothing: a disabled field, a hidden layer effect, a check's
  // findings once they're out of date, an account signed out of and a resolved comment.
  "color-contrast": {
    except: [
      'section[aria-label$="\'s look"] *',
      "[data-contrast-sample]",
      "[data-faded] *",
      "fieldset[disabled] *",
      // White initials on an account's color, which stays as it's always been so nobody's avatar changes
      // (packages/presence-colors). In some hues it's under 4.5:1.
      '[style*="oklch(0.6 0.13 "]',
      // The kit's keys are 4.34:1 in light.
      '[data-slot="kbd"]',
      // White on the canvas's layer color. Then its screen and component colors in light, in the screen container
      // exploration, and on the picked element, in the code panel exploration.
      '.text-2xs[style*="--canvas-layer"]',
      '.-top-6[style*="--canvas-"]',
      'button.self-start[style*="--canvas-"]',
      'section[aria-label="Code"] button [style*="--canvas-component"]',
      // The canvas's labels fade as it zooms out.
      '[style*="opacity: 0."] .name-text'
    ]
  },

  // The rule joins the pieces of text in a control with no spaces, so it can't find them in a name that has them. These
  // hold several pieces, such as initials, a key or a picture, and each one's name says what its text does.
  "label-content-name-mismatch": {
    except: [
      // Faces and accounts, which show initials.
      '[data-slot="popover-trigger"]',
      '[data-slot="tooltip-trigger"][aria-haspopup="dialog"]',
      '[aria-label^="Your account"]',
      '[aria-label^="Switch to "]',
      '[aria-label^="Sign in again as "]',
      // With the key that does the same.
      '[aria-label^="Resume "]',
      '[aria-label^="Stop "]',
      '[aria-label="Open a folder"]',
      '[aria-label="Open a project file"]',
      // With the values they set or show.
      '[aria-label="Levels shown"]',
      '[aria-label="Export sizes"]',
      '[aria-label*=" margin: "]',
      '[aria-label*=" border: "]',
      '[aria-label*=" padding: "]',
      '[aria-roledescription="grid map"]',
      '[aria-label="Uppercase"]',
      '[aria-label="Lowercase"]',
      '[aria-label="Title case"]',
      '[aria-label="Small caps"]',
      // Rows and tiles, with details or a picture beside the name.
      '[aria-label="Copy the error\'s details"]',
      '[aria-label^="Show "][aria-label*=" layer"]',
      '[aria-label="Shadcn"]',
      '[aria-label="Mantine"]',
      '[aria-label="Wrap in a layout"]',
      '[aria-label="Check accessibility"]',
      // Explorations: messages, comments and states.
      '[aria-label*=". Asked you "]',
      '[aria-label^="Maya Chen: "]',
      '[aria-label^="Lena Fischer: "]',
      '[aria-label^="Comment from "]',
      '[aria-label^="Comment on change "]',
      '[aria-label$=" state"]',
      '[aria-label^="Plan card, "]'
    ]
  }
} satisfies Record<string, Exception>

/** The exceptions as axe takes them: each rule's selector, without the elements left out. */
export const a11yRules = [
  ...Object.entries<Exception>(exceptions).map(([id, { checks = "*", except }]) => ({
    id,
    selector: checks
      .split(", ")
      .map((each) => `${each}:not(${except.join(", ")})`)
      .join(", ")
  })),
  // Chromium, the only browser the app runs in, lets the keyboard into every area that scrolls.
  { id: "scrollable-region-focusable", enabled: false }
]
