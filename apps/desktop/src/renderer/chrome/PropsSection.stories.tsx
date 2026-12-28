import { designStates, editNode } from "@parity-app/core"
import { layersSelection } from "@parity-app/editor"
import { updateContainer } from "@parity-app/multiplayer"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { userEvent, within } from "storybook/test"
import { AttributesSection, PropsSection } from "../inspector/sections/PropsSection.tsx"
import { design, example, node } from "../stories/fixtures.tsx"
import { inspecting, search, SectionStage, slowly } from "./inspector-stories.tsx"

/**
 * A component layer's props, as the layer panel shows them, inferred from the component's source: variants offer their
 * options, booleans a switch, numbers and strings an input, each with its default. What it passes on to its element is
 * in Sections › Attributes.
 */
const meta = {
  title: "Parity/Inspector/Sections/Props/Code component",
  render: () => <PropsSection />,
  decorators: [
    (Story) => (
      <SectionStage>
        <Story />
      </SectionStage>
    )
  ]
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

/** Selects one layer of an example design, in a state when one is named. */
const pick = (designName: string, layerName: string, state?: string) =>
  inspecting("design", () =>
    layersSelection(design(designName), [node(designName, layerName)], state ? { state } : undefined)
  )

/** Button's variants and its boolean, on Plan card's call to action: variant set to outline, size left at its default. */
export const VariantsAndBooleans: Story = { loaders: [pick("Plan card", "Call to action")] }

/** Badge with nothing set: each variant shows its default as a placeholder. */
export const AllDefaults: Story = { loaders: [pick("Plan card", "Popular")] }

/** A prop inferred as a number, the search field's size: a number input, with its default as the placeholder. */
export const NumberProp: Story = { loaders: [pick("Projects", "Search input")] }

/** Content given as a number rather than text: the children prop can only say it's set in layers. */
export const NumberAsContent: Story = {
  loaders: [
    inspecting("design", () => {
      const key = design("Pricing")
      const id = node("Pricing", "Badge")
      updateContainer(example().doc, key, "Change children", (container) =>
        editNode(container, designStates(container)[0]!.id, id, { props: { children: 12 } })
      )

      return layersSelection(key, [id])
    })
  ]
}

/** An icon from Lucide, with the props its set's icons share, read from one of them: its size and stroke options. */
export const IconProps: Story = { loaders: [pick("Plan card", "lucide/Check")] }

/** A component that takes no props of its own and sets none: there's nothing to set. */
export const NoProps: Story = { loaders: [pick("Plan card", "CardContent")] }

/** Before the project's props are read from source: it says so, and shows only the props the layer sets. */
export const PropsNotReadYet: Story = {
  loaders: [
    inspecting("design", () => {
      // Forgets the props read from source, as before they've been read.
      example().components.set({})

      return layersSelection(design("Plan card"), [node("Plan card", "Call to action")])
    })
  ]
}

/** Props a state changes, Button's in Outline: each control with the change dot, and a reset. */
export const ChangedInAState: Story = { loaders: [pick("Button", "Button", "outline")] }

/** A variant's options open: every option, and the default to go back to. */
export const ChoosingAVariant: Story = {
  loaders: [pick("Plan card", "Call to action")],
  play: async ({ canvasElement }) => {
    const [variant] = await within(canvasElement).findAllByRole("combobox", undefined, slowly)
    await userEvent.click(variant!)
    await within(document.body).findByRole("listbox", undefined, slowly)
  }
}

/** Adding to an icon: its color and stroke width are SVG attributes it passes on, found in Attributes. */
export const AddingAnIconAttribute: Story = {
  render: () => <AttributesSection />,
  loaders: [pick("Plan card", "lucide/Check")],
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Add an attribute" }, slowly))
    await search(
      await within(document.body).findByPlaceholderText("Search attributes", undefined, slowly),
      "strokeWidth"
    )
  }
}
