import { Button, Popover, PopoverContent, PopoverTrigger } from "@buildkitgg/shadcn"
import {
  clearSlot,
  type ContainerSpec,
  type DesignNode,
  fillSlotWithComponent,
  fillSlotWithLayer,
  findNode,
  type InstanceNode,
  type InstanceSlot,
  instanceSlots,
  slotCandidates,
  slotComponents
} from "@parity-app/core"
import { slotPreviewTree } from "@parity-app/editor"
import type { ContainerEntry } from "@parity-app/multiplayer"
import { ArrowLeft, SquareDashed } from "lucide-react"
import type { HTMLAttributes, ReactElement, ReactNode } from "react"
import { useProject } from "../canvas/context.ts"
import { kindColors, layerLabel, nodeColor, NodeIcon } from "../canvas/kinds.tsx"
import { projectLibrary } from "../canvas/layers.ts"
import { treePreviewJob, useOneOffPreview } from "../component-previews.ts"
import { Field, FieldGrid } from "../inspector/controls/field-row.tsx"
import { shownName, TypeTile } from "../inspector/controls/instance-section.tsx"
import { type LayersDrag, SlotPickerField } from "../inspector/controls/slot-picker.tsx"
import { useContainerEntries } from "../project-doc.ts"
import { notify } from "../toasts.tsx"
import { useHoverCard } from "./hover-card.ts"
import { updateAndRecord } from "./inspector-events.ts"
import { PanelSection, panelEnd } from "./PanelSection.tsx"
import { revealSelection } from "./reveal.ts"

/*
 * An instance's slots (PAR-84): in its panel each is a row after the params, picking what fills it from the design's
 * layers and the project's components (PAR-1046), with a picture of what shows there on hover; selected, a slot has a
 * panel of its own, and a click in Components adds into it.
 */

const slotColor = kindColors.component

/** The names of the layers filling a slot, as Layers names them; none while it shows its placeholder. */
function useFillNames(slot: InstanceSlot): string[] {
  const session = useProject()
  const entries = useContainerEntries(session)
  const library = projectLibrary(session)

  return slot.fill.map((node) => layerLabel(node, entries, library, session.info.libraries))
}

/**
 * Changes what fills a slot as one undoable step, recorded as the slot's layers, by id, before and after (PAR-713).
 */
function useSlotChange(entry: ContainerEntry, instance: InstanceNode) {
  const { doc } = useProject()

  return (slot: InstanceSlot, label: string, change: (container: ContainerSpec) => ContainerSpec) =>
    updateAndRecord(doc, entry.key, label, change, {
      field: `slots.${slot.name}`,
      layers: [instance.id],
      read: (container) => {
        const node = findNode(container.root, instance.id)

        return node?.type === "instance" ? node.slots?.[slot.name]?.map((layer) => layer.id) : undefined
      }
    })
}

/** Clears a slot as one undoable step, deleting what fills it. */
function useClear(entry: ContainerEntry, instance: InstanceNode) {
  const change = useSlotChange(entry, instance)

  return (slot: InstanceSlot) =>
    change(slot, `Clear ${slot.name}`, (container) => ({
      ...container,
      root: clearSlot(container.root, instance.id, slot.name)
    }))
}

/** What fills a slot, as its card says it: its layer's name, or nothing while it's empty. */
function SlotState({ slot }: { slot: InstanceSlot }) {
  const [name] = useFillNames(slot)

  return name === undefined ? null : <span className="min-w-0 truncate text-xs">{name}</span>
}

/**
 * A picture of what shows in a slot, drawn by itself: what the instance fills it with, or its placeholder, faded inside
 * a dashed edge, while it's empty.
 */
function SlotPicture({ slot }: { slot: InstanceSlot }) {
  const session = useProject()
  const filled = slot.fill.length > 0
  const library = projectLibrary(session)

  const job = treePreviewJob(session, `slot:${slot.node.id}:${JSON.stringify(slot.fill).length}`, (viewport) =>
    slotPreviewTree(slot, library, viewport)
  )

  const preview = useOneOffPreview(job)
  const edge = filled ? "ring-1 ring-border ring-inset" : "border border-dashed border-muted-foreground/40"
  let shown: ReactNode

  if (preview?.image) {
    shown = (
      <img
        src={preview.image.large}
        alt=""
        width={preview.image.width / 2}
        height={preview.image.height / 2}
        className={`max-h-48 max-w-full object-contain ${filled ? "" : "opacity-50"}`}
      />
    )
  } else if (preview?.error) {
    shown = <span className="type-message text-muted-foreground">{preview.error}</span>
  } else {
    // A shimmer while it's drawn, as a component's preview has.
    shown = (
      <>
        <span
          aria-hidden
          data-process-motion
          className="h-20 w-full rounded"
          style={{
            background:
              "linear-gradient(100deg, var(--muted) 30%, color-mix(in oklch, var(--muted), var(--foreground) 10%) 50%, var(--muted) 70%) 0 0 / 200% 100%",
            animation: "process-shimmer 1.6s linear infinite"
          }}
        />
        <span className="sr-only">Drawing a picture of it</span>
      </>
    )
  }

  return (
    <div className={`grid min-h-24 place-items-center overflow-hidden rounded-md bg-muted/40 p-2 ${edge}`}>{shown}</div>
  )
}

/** A slot's card beside its row, opened by resting the pointer on the row or by the left arrow key, as a component's is. */
function SlotCard({
  slot,
  card,
  children
}: {
  slot: InstanceSlot
  card: ReturnType<typeof useHoverCard>
  children: ReactElement
}) {
  const filled = slot.fill.length > 0

  return (
    <Popover open={card.open} onOpenChange={card.setOpen}>
      {/* The row opens its card by resting on it or by a key; a click opens its list instead. */}
      <PopoverTrigger render={children} nativeButton={false} onClick={(event) => event.preventBaseUIHandler()} />
      <PopoverContent
        aria-label={`${slot.name} slot`}
        className="flex w-72 flex-col gap-2 p-3"
        align="start"
        side="left"
        sideOffset={12}
        id={card.id}
        initialFocus={card.takesFocus}
        finalFocus={card.returnFocus}
        onPointerEnter={card.stay}
        onPointerLeave={card.leave}
      >
        <div className="flex items-center gap-1.5 text-xs">
          <span className="font-mono">{slot.name}</span>
          <span className="ml-auto flex items-center gap-1.5">
            <SlotState slot={slot} />
          </span>
        </div>
        {card.open && <SlotPicture slot={slot} />}
        {!filled && <p className="text-xs text-muted-foreground">Placeholder showing</p>}
      </PopoverContent>
    </Popover>
  )
}

/**
 * What fills a slot, picked from the design's layers and the project's components or dropped from Layers (PAR-1046),
 * with Clear inside the field: in the slot's row on its instance, and at the top of its own panel. `box` is what the
 * field's box takes from what it sits in, as a row's card's handlers.
 */
function SlotFill({
  entry,
  instance,
  slot,
  ...box
}: { entry: ContainerEntry; instance: InstanceNode; slot: InstanceSlot } & Omit<
  HTMLAttributes<HTMLDivElement>,
  "children" | "className" | "onChange" | "slot"
>) {
  const session = useProject()
  const entries = useContainerEntries(session)
  const library = projectLibrary(session)
  const clear = useClear(entry, instance)
  const change = useSlotChange(entry, instance)
  const label = shownName(slot.name)
  const candidates = slotCandidates(entry.container.root, instance.id)

  const named = (node: DesignNode) => layerLabel(node, entries, library, session.info.libraries)

  const shown = (node: DesignNode) => ({
    id: node.id,
    name: named(node),
    icon: (
      <NodeIcon
        node={node}
        libraries={session.info.libraries}
        className="size-3 shrink-0"
        style={{ color: nodeColor(node) }}
      />
    )
  })

  const fillWith = (id: string) =>
    change(slot, `Fill ${slot.name}`, (container) => fillSlotWithLayer(container, instance.id, slot.name, id))

  // Only the design's own layers can go in, and of those, not the instance or what it's inside.
  const drop = ({ design, ids }: LayersDrag) => {
    const first = ids[0]
    const dropped = first === undefined ? undefined : findNode(entry.container.root, first)
    const allowed = candidates.find((candidate) => ids.includes(candidate.node.id))

    if (design !== entry.key) {
      notify.info("Can't drop that here", { description: `Only layers in this design can go in ${label}.` })
    } else if (allowed) {
      fillWith(allowed.node.id)
    } else if (dropped) {
      notify.info("Can't drop that here", {
        description:
          first === instance.id
            ? `${named(dropped)} can't go in its own slot.`
            : `${named(dropped)} can't go in ${label}, which is inside it.`
      })
    }
  }

  const select = (node: string) => {
    session.selection.set({ design: entry.key, node })
    revealSelection(session)
  }

  return (
    <SlotPickerField
      label={label}
      layer={slot.fill[0] && shown(slot.fill[0])}
      layers={candidates.map(({ node, depth, parent }) => ({
        ...shown(node),
        depth,
        parent: parent && named(parent)
      }))}
      components={slotComponents(
        entries.map((each) => each.container),
        entry.container,
        instance
      ).map(({ id, name }) => ({ id, name }))}
      onPickLayer={fillWith}
      onPickComponent={(component) =>
        change(
          slot,
          `Fill ${slot.name}`,
          (container) => fillSlotWithComponent(container, instance.id, slot.name, component).container
        )
      }
      onDropLayers={drop}
      onClear={() => clear(slot)}
      onSelectLayer={select}
      {...box}
    />
  )
}

/** One slot after an instance's params: what fills it, and its card. */
function SlotRow({ entry, instance, slot }: { entry: ContainerEntry; instance: InstanceNode; slot: InstanceSlot }) {
  const card = useHoverCard()

  return (
    <Field label={shownName(slot.name)} icon={<TypeTile type="slot" />} hint="Shown in place of its placeholder">
      <SlotCard slot={slot} card={card}>
        {/* The card sits by the row's box: resting on it, or the left arrow key in an empty input, opens it. */}
        <div className="min-w-0">
          <SlotFill
            entry={entry}
            instance={instance}
            slot={slot}
            aria-describedby={card.open ? card.id : undefined}
            onPointerEnter={card.enter}
            onPointerLeave={card.leave}
            onKeyDown={(event) => {
              // Typed text keeps the arrow, to move through it.
              if (event.key === "ArrowLeft" && !(event.target instanceof HTMLInputElement && event.target.value)) {
                card.openWithKeyboard()
              }
            }}
          />
        </div>
      </SlotCard>
    </Field>
  )
}

/** One of the design's own instances' slots, after its params. Nothing for a component without slots. */
export function InstanceSlotFields({ entry, instance }: { entry: ContainerEntry; instance: InstanceNode }) {
  const session = useProject()
  const slots = instanceSlots(instance, projectLibrary(session))

  return (
    slots.length > 0 && (
      <FieldGrid>
        {slots.map((slot) => (
          <SlotRow key={slot.node.id} entry={entry} instance={instance} slot={slot} />
        ))}
      </FieldGrid>
    )
  )
}

/**
 * A selected slot of one of the design's instances (PAR-1063), which a click in Components adds into: its name, the
 * instance it's in, then what fills it, picked as on the instance's row, and a picture of what shows there.
 */
export function SlotPanel({
  entry,
  instance,
  slot
}: {
  entry: ContainerEntry
  instance: InstanceNode
  slot: InstanceSlot
}) {
  const session = useProject()
  const entries = useContainerEntries(session)
  const filled = slot.fill.length > 0
  const name = layerLabel(instance, entries, projectLibrary(session), session.info.libraries)

  return (
    <>
      <div className={`border-b py-3 pl-4 ${panelEnd}`}>
        <div className="flex h-7 items-center gap-2">
          <SquareDashed className="size-4 shrink-0" style={{ color: slotColor }} />
          {/* The selection's title, in code, so at code's semibold rather than a name's. */}
          <span className="truncate px-1.5 font-mono text-base font-semibold">{slot.name}</span>
        </div>
        <p className="mt-0.5 flex items-center gap-1 pl-6 text-xs text-muted-foreground">
          Slot in
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs"
            onClick={() => {
              session.selection.set({ design: entry.key, node: instance.id })
              revealSelection(session)
            }}
          >
            <ArrowLeft className="size-3" /> {name}
          </Button>
        </p>
      </div>
      <PanelSection title="Contents">
        <SlotFill entry={entry} instance={instance} slot={slot} />
        {!filled && <p className="type-description mt-1.5 px-1 text-muted-foreground">Placeholder showing</p>}
        <div className="mt-2">
          <SlotPicture slot={slot} />
        </div>
      </PanelSection>
    </>
  )
}
