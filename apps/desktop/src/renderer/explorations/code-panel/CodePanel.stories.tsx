import { layersSelection } from "@parity-app/editor"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, waitFor, within } from "storybook/test"
import { setLayout } from "../../chrome/layout.ts"
import { addWelcome, design, example, node, onCanvas, welcomeTitle } from "../../stories/fixtures.tsx"
import { CodeExploration } from "./CodeExploration.tsx"
import { setPicking } from "./inspect.ts"

/**
 * The inspector's Code tab (PAR-167), set aside on 2026-11-12 with the rest of the code side (PAR-1027) and kept in
 * case it comes back. It stands where the inspector was: the selected component layer's component and file, the
 * elements it draws that the project's files wrote, each with its file and line, and the picked one's lines. Inspect
 * picks an element on the canvas instead, outlined with its file and line. The lines come from the project's dev
 * server, which tags each element its files write.
 */
const meta = {
  title: "Parity/Explorations/Code/Code panel",
  component: CodeExploration
} satisfies Meta<typeof CodeExploration>

export default meta

type Story = StoryObj<typeof meta>

const panel = () => within(document.body)

/** The Code panel in the inspector's place, a layer of a screen selected, or nothing, and the screen framed. */
const selecting = (screen: "Sign in" | "Welcome", layer: string | undefined, then?: () => Promise<void>) =>
  onCanvas(
    [screen],
    () => {
      if (screen === "Welcome") {
        addWelcome()
      }

      setPicking(false)
      setLayout({ right: false })

      if (layer) {
        example().selection.set(layersSelection(design(screen), [node(screen, layer)]))
      }
    },
    then
  )

/** The Code panel. */
async function codePanel(): Promise<HTMLElement> {
  return panel().findByRole("region", { name: "Code" }, { timeout: 10_000 })
}

/**
 * The header, one of the app's own components, selected: its component and file, the elements it draws with the file
 * and line each is written on, as the code nests them, and the first one's lines, its own highlighted.
 */
export const ComponentLayer: Story = selecting("Welcome", "Header", async () => {
  const section = within(await codePanel())
  await expect(await section.findByText("src/components/page-header.tsx", undefined, { timeout: 10_000 })).toBeVisible()
  await section.findAllByText(/^page-header\.tsx:\d+$/, undefined, { timeout: 10_000 })
})

/** An element picked from the list, the header's title: outlined on the canvas, with its lines below. */
export const ElementPicked: Story = selecting("Welcome", "Header", async () => {
  const section = within(await codePanel())
  const row = (await section.findAllByRole("button", { name: /^h1\s*page-header\.tsx:\d+$/ }, { timeout: 10_000 }))[0]!
  await userEvent.click(row)
  await waitFor(() => expect(row).toHaveAttribute("aria-current", "true"))
  await section.findByText(/^page-header\.tsx:\d+$/, { selector: "[data-slot=code-block-header] *" })
})

/**
 * Inspect on, with the pointer over the header: the canvas outlines the title the project's `page-header.tsx` writes,
 * with its tag, file and line. A click would pick it and select the layer it's in.
 */
export const Inspecting: Story = selecting("Welcome", "Header", async () => {
  await userEvent.click(within(await codePanel()).getByRole("button", { name: /Inspect/ }))
  const title = welcomeTitle()
  const box = title.getBoundingClientRect()
  title.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      composed: true,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2
    })
  )
  const overlay = document.querySelector<HTMLElement>("[data-inspect-overlay]")!
  await within(overlay).findByText(/^page-header\.tsx:\d+$/, undefined, { timeout: 5000 })
})

/** A library's component, the sign in error's alert: it's from the library, so its elements have no lines here. */
export const LibraryComponent: Story = selecting("Sign in", "Sign in error", async () => {
  await within(await codePanel()).findByText(/so its elements have no lines in the project/)
})

/** Nothing selected: the panel says what to select, and Inspect picks an element on the canvas instead. */
export const NothingSelected: Story = selecting("Sign in", undefined, async () => {
  await within(await codePanel()).findByText("Select a component")
})

/**
 * Picking with nothing selected: Inspect, then a click on the header's title selects the layer it's in and shows where it's
 * written.
 */
export const PickedOnCanvas: Story = selecting("Welcome", undefined, async () => {
  await userEvent.click(await within(await codePanel()).findByRole("button", { name: /Inspect/ }))
  const title = welcomeTitle()
  const box = title.getBoundingClientRect()
  const at = { bubbles: true, cancelable: true, composed: true, button: 0, pointerId: 1, isPrimary: true }
  const point = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }
  title.dispatchEvent(new PointerEvent("pointermove", { ...at, ...point }))
  title.dispatchEvent(new PointerEvent("pointerdown", { ...at, ...point, buttons: 1 }))
  const code = within(await codePanel())
  await code.findByText(/^page-header\.tsx:\d+$/, { selector: "[data-slot=code-block-header] *" }, { timeout: 5000 })
})

/** A text layer, the terms under the card: Parity's own layer, drawn from the design file, has no line to show. */
export const ParityLayer: Story = selecting("Sign in", "Terms", async () => {
  await within(await codePanel()).findByText(/is Parity's own layer/)
})
