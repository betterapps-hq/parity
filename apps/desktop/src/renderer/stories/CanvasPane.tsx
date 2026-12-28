import type { CSSProperties, ReactNode } from "react"
import { canvasBackground, type Theme } from "./canvas-kit.tsx"

interface CanvasPaneProps {
  theme: Theme
  width: number
  height: number
  children: ReactNode
}

/** Each pane's color scheme, so colors chosen by `light-dark()` follow the pane's theme rather than the page's. */
const schemes: Record<Theme, string> = { light: "scheme-light", dark: "scheme-dark" }

let lightTokens: CSSProperties | undefined

/**
 * The light theme's tokens, for a light pane on a dark page. The stylesheets set them on `:root` alone, so inside
 * `.dark` nothing else brings them back.
 */
function lightTheme(): CSSProperties {
  lightTokens ??= Object.fromEntries(
    [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .flatMap((rule) =>
        rule instanceof CSSStyleRule && rule.selectorText === ":root"
          ? [...rule.style].flatMap((name) =>
              name.startsWith("--") ? [[name, rule.style.getPropertyValue(name)] as const] : []
            )
          : []
      )
  )

  return lightTokens
}

/**
 * A piece of the canvas in one theme, `width` wide at most and `height` tall at least. What's inside is placed
 * absolutely, in pixels from its top-left, or flows and grows it. It's a container, so what's inside can respond to how
 * wide the canvas is.
 */
export function CanvasPane({ theme, width, height, children }: CanvasPaneProps) {
  return (
    <div
      className={`${theme} ${schemes[theme]} @container relative overflow-hidden rounded-xl border text-foreground`}
      style={{
        ...(theme === "light" && lightTheme()),
        width,
        maxWidth: "100%",
        minHeight: height,
        background: canvasBackground[theme]
      }}
    >
      {children}
    </div>
  )
}
