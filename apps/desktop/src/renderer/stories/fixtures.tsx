import { Toaster, TooltipProvider } from "@buildkitgg/shadcn"
import { childNodes, type ComponentRenderStatus, type DesignNode } from "@parity-app/core"
import { addContainer, containerEntries, containerEntry } from "@parity-app/multiplayer"
import type { ReactNode } from "react"
import { expect, userEvent, waitFor, within } from "storybook/test"
import { Box } from "tldraw"
import type { ProjectInfo, ServiceMethods } from "../../shared/protocol.ts"
import { canvasIdFor } from "../canvas/CanvasEditor.tsx"
import { ProjectContext } from "../canvas/context.ts"
import { ProjectColors } from "../canvas/project-colors.tsx"
import { getPreferences, type Preferences, setPreferences } from "../chrome/preferences.ts"
import { startPreviews } from "../component-previews.ts"
import { findFrames, findNodeElement } from "../frame.ts"
import { resetWindowStores } from "../store.ts"
import { notify } from "../toasts.tsx"
import { type ProjectSession, useProject, workspace } from "../workspace.ts"
import { answering, projectInfo, resetHost, roots } from "./host.ts"

/*
 * What stories share: opening a project fresh, finding the example's designs and layers, pointing the canvas at them,
 * the providers the window gives a project, and changes that last until the story ends. The stand-in host is installed
 * by the preview, which also runs `restore` when each story ends.
 */

// For looking into a story from the browser's console.
Object.assign(window, { parity: { workspace } })

export type ProjectName = keyof typeof roots

/**
 * Starts a story from the same place every time: the project closed, then the one named opened, once its components'
 * props have been read. A slow project is left opening; with none named, the window is on Home.
 */
export async function openProject(name?: ProjectName): Promise<void> {
  notify.close()
  await workspace.flush().catch(() => undefined)
  await workspace.close()

  if (!name) {
    return
  }

  const opening = workspace.open(roots[name])

  if (name === "slow") {
    return
  }

  const project = await opening

  // Props are read a moment after a project opens; waiting for them shows each panel as it settles.
  for (let tries = 0; project?.session && tries < 100; tries++) {
    if (Object.keys(project.session.components.get()).length > 0) {
      break
    }

    await pause(50)
  }
}

/** The open example project's session. */
export function example(): ProjectSession {
  return sessionAt(roots.example)
}

/** The window's project, when it's the one in `root`. */
export function sessionAt(root: string): ProjectSession {
  const project = workspace.getProject()
  const session = project?.id === root ? project.session : undefined

  if (!session) {
    throw new Error(`${root} isn't open`)
  }

  return session
}

/** A design's key in the example, by its name, such as `Pricing`. */
export function design(name: string): string {
  const entry = containerEntries(example().doc).find((candidate) => candidate.container.name === name)

  if (!entry) {
    throw new Error(`The example has no design named ${name}`)
  }

  return entry.key
}

/** A library component's export, without its library's path: `Badge` for `shadcn/Badge`. */
function exportName(component: string): string {
  return component.slice(component.lastIndexOf("/") + 1)
}

/**
 * The id of a design's first layer with a name, its first instance of a component, by its id or its export's name, or
 * its first text that says it, as the Layers panel names them: inside layouts and inside components' slots alike.
 */
export function node(designName: string, name: string): string {
  const find = (current: DesignNode): string | undefined => {
    if (
      current.name === name ||
      (current.type === "component" && (current.component === name || exportName(current.component) === name)) ||
      (current.type === "text" && current.text === name)
    ) {
      return current.id
    }

    return childNodes(current).reduce<string | undefined>((found, child) => found ?? find(child), undefined)
  }

  const entry = containerEntry(example().doc, design(designName))
  const found = entry && find(entry.container.root)

  if (!found) {
    throw new Error(`${designName} has no layer named ${name}`)
  }

  return found
}

/** A project in another folder, as the service would open it: the example's components and designs under its name. */
export function projectAt(folder: string, change: Partial<ProjectInfo> = {}): ProjectInfo {
  const name = folder.split(/[\\/]/).at(-1) ?? folder

  return { ...projectInfo(roots.example), id: folder, root: folder, name, ...change }
}

/** A project in another folder with no designs yet, which opens quicker than a copy of the example. */
export function blankProjectAt(folder: string): ProjectInfo {
  const info = projectAt(folder)

  return { ...info, documents: [], mainDocument: `${info.name}.par` }
}

/**
 * Opens each project in turn in place of the window's, so the last stays open and the others are recent. They share
 * the example's inferred components, which are slow to copy.
 */
export async function openInTurn(...projects: ProjectInfo[]): Promise<void> {
  const ids = new Set(projects.map((project) => project.id))
  let components: Promise<ServiceMethods["project.components"]["result"]> | undefined
  answering({
    "project.open": (params, usual) => projects.find((project) => project.root === params.root) ?? usual(),
    "project.components": (params, usual) => (ids.has(params.projectId) ? (components ??= usual()) : usual())
  })

  for (const project of projects) {
    await workspace.open(project.root)
  }
}

/** Waits until what a story finds shows. A dialog, menu or toast fades in, so it's there a moment before it's visible. */
export async function untilVisible(found: HTMLElement | Promise<HTMLElement>): Promise<void> {
  const element = await found
  await waitFor(() => expect(element).toBeVisible())
}

/**
 * Shows one of the open project's lenses, such as Pages, as a click on it in the lens bar does, in Screens' place, once
 * the project has opened on Screens' tab.
 */
export async function showLens(name: string): Promise<void> {
  const bar = () => within(within(document.body).getByRole("toolbar", { name: "Lenses" }))
  const screens = await waitFor(() => bar().getByRole("button", { name: "Screens" }), { timeout: 30_000 })
  await waitFor(() => expect(screens.getAttribute("aria-pressed")).toBe("true"), { timeout: 30_000 })
  const lens = bar().getByRole("button", { name })
  await userEvent.click(lens)
  await waitFor(() => expect(lens.getAttribute("aria-pressed")).toBe("true"))
}

/**
 * Points the canvas at designs of the example, once it has mounted and fitted itself to the whole board, as someone
 * would before working on them. The example's boards are spread wide, so fitting them all shows them tiny.
 */
export async function frameDesigns(...names: string[]): Promise<void> {
  const editor = await until(() => example().editor)

  const measure = () => {
    const bounds = names.flatMap((name) => editor.getShapePageBounds(canvasIdFor(design(name))) ?? [])

    return bounds.length > 0 ? Box.Common(bounds) : undefined
  }

  // Boards size themselves once their frames render, which they do only in view. The canvas first fits itself to every
  // board, which draws them all: wait for that, then for their sizes to settle, and frame them again if they change.
  const settled = async () => {
    let last = ""

    for (let tries = 0; tries < 40; tries++) {
      await pause(150)
      const now = JSON.stringify(measure())

      if (tries > 3 && now === last) {
        return now
      }

      last = now
    }

    return last
  }

  await pause(1200)
  let framed = ""

  for (let pass = 0; pass < 4; pass++) {
    const now = await settled()
    const box = measure()

    if (!box || now === framed) {
      return
    }

    // Small components show at their real size rather than blown up to fill the canvas.
    editor.zoomToBounds(box, { inset: 48, targetZoom: 1 })
    framed = now
  }
}

/**
 * A story of the whole window pointed at designs of the example: `setup` runs once the example is open, before the
 * canvas mounts, and `then` once the designs are framed.
 */
export function onCanvas<Setup, Then>(designs: string[], setup?: () => Setup, then?: () => Then) {
  return {
    loaders: [
      async () => {
        await openProject("example")
        await Promise.resolve(setup?.())
      }
    ],
    play: async () => {
      await frameDesigns(...designs)
      await Promise.resolve(then?.())
    }
  }
}

/**
 * Adds a Welcome screen to the example whose Header is one of the app's own components, `page-header.tsx`. The
 * example's designs otherwise use only its library's, whose elements have no lines in the project.
 */
export function addWelcome(): void {
  const { doc } = example()

  addContainer(doc, doc.main, {
    id: "story-welcome",
    name: "Welcome",
    kind: "screen",
    position: { x: -2400, y: -800 },
    root: {
      id: "story-welcome-page",
      type: "layout",
      style: { padding: { step: 32 } },
      children: [
        {
          id: "story-welcome-header",
          type: "component",
          name: "Header",
          component: "PageHeader",
          props: { title: "Welcome back", description: "Pick up where you left off." }
        }
      ]
    }
  })
}

/** The title Welcome's Header draws, which `page-header.tsx` writes. */
export function welcomeTitle(): HTMLElement {
  const title = layerElement("Welcome", "Header").querySelector("h1")

  if (!title) {
    throw new Error("Welcome's header draws no title")
  }

  return title
}

/** A layer of the example as its first frame on the canvas draws it, to point or drag at. */
export function layerElement(designName: string, layerName: string): HTMLElement {
  const host = findFrames(document, design(designName))[0]
  const element = host && findNodeElement(host, node(designName, layerName))

  if (!element) {
    throw new Error(`${layerName} in ${designName} isn't on the canvas`)
  }

  return element
}

/**
 * The app's providers and a project around what a story shows, as the window gives them: the window's project, when
 * it's the one named. `className` lays out the stage, full height by default.
 */
export function ProjectStage({
  children,
  project,
  className = "flex h-screen bg-background text-foreground"
}: {
  children: ReactNode
  project?: ProjectName
  className?: string
}) {
  const open = useProject()
  const session = !project || open?.id === roots[project] ? open?.session : undefined

  if (!session) {
    return null
  }

  return (
    <TooltipProvider>
      <ProjectContext value={session}>
        <ProjectColors className={className}>{children}</ProjectColors>
      </ProjectContext>
      <Toaster />
    </TooltipProvider>
  )
}

/** What to undo when the story ends, newest last. */
const undo: (() => void)[] = []

/**
 * Makes the example's previews while the story is open, as its tab does in the app, for stories that show a panel
 * without the project's view.
 */
export function makingPreviews(): void {
  undo.push(startPreviews(example()))
}

/** Changes preferences until the story ends. */
export function preferring(change: Partial<Preferences>): void {
  const before = getPreferences()
  setPreferences(change)
  undo.push(() => setPreferences(before))
}

/**
 * Makes the example's components read as failing to draw, with these errors by id, until the story ends. The example
 * draws everywhere, and its guest is shared by every story, so this wraps the guest's own status rather than breaking
 * a component.
 */
export function failingToDraw(errors: Record<string, string>): void {
  const guest = example().loaded.guest
  const real = guest.renderStatus

  if (!real) {
    return
  }

  const failing: Record<string, ComponentRenderStatus> = Object.fromEntries(
    Object.entries(errors).map(([id, error]) => [id, { error }])
  )

  let seen: Record<string, ComponentRenderStatus> | undefined
  let merged = failing

  guest.renderStatus = {
    get: () => {
      const now = real.get()

      if (now !== seen) {
        seen = now
        merged = { ...now, ...failing }
      }

      return merged
    },
    subscribe: real.subscribe
  }
  undo.push(() => {
    guest.renderStatus = real
  })
}

/** Keeps links the app opens in the browser from opening, until the story ends. */
export function keepingLinks(): void {
  const usual = window.open
  window.open = () => null
  undo.push(() => {
    window.open = usual
  })
}

/** An answer that never comes, to show what waiting looks like. Nothing waits on it once the story ends. */
export function never<T>(): Promise<T> {
  return new Promise(() => undefined)
}

/**
 * Puts back what a story changed when it ends: the service's answers, preferences, links, notifications nobody
 * dismissed, and the dialogs it left open, since whether they're open outlives the story. Every window-wide store goes
 * back to its first value, so the next story starts as a new window does: panels and preferences at their defaults,
 * nothing done or picked yet.
 */
export function restore(): void {
  for (const step of undo.splice(0).reverse()) {
    step()
  }

  resetHost()
  resetWindowStores()
  clearNotifications()
  // From inside the dialog, as a person would press it, so the canvas's own Escape handling leaves it alone.
  const dialog = document.querySelector("[role=dialog], [role=alertdialog]")
  dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
}

/** Dismisses every notification; ones nobody dismissed would show again in the next story. */
export function clearNotifications(): void {
  notify.close()
}

/**
 * Types into a text field a character at a time, as the keyboard does. `userEvent.type` changes the field without
 * React seeing it here, so a controlled field like a search shows the text but doesn't search.
 */
export async function typeInto(field: HTMLInputElement, text: string): Promise<void> {
  field.focus()
  const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!

  for (const character of text) {
    value.set!.call(field, field.value + character)
    field.dispatchEvent(new InputEvent("input", { bubbles: true, data: character, inputType: "insertText" }))
    await pause(30)
  }
}

/** Waits for a notification and points at it, which holds it open as it does for a person, so it can be read. */
export async function holdToast(text: string | RegExp): Promise<void> {
  const shown = await waitFor(
    () => {
      const toasts = [...document.querySelectorAll<HTMLElement>('[data-slot="toast"]')]
      const found = toasts.find((candidate) => within(candidate).queryByText(text))

      if (!found) {
        throw new Error(`No notification says ${String(text)}`)
      }

      return found
    },
    { timeout: 8000 }
  )

  await userEvent.hover(shown)
}

/** The tooltip showing, if one is. Base UI draws tooltips as visual labels only, with no role to find them by. */
export function tooltip(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="tooltip-content"][data-open]')
}

/** Waits for a tooltip to show. */
export function findTooltip(options?: { timeout?: number }): Promise<HTMLElement> {
  return waitFor(() => {
    const shown = tooltip()

    if (!shown) {
      throw new Error("No tooltip is showing")
    }

    return shown
  }, options)
}

async function until<T>(get: () => T | undefined): Promise<T> {
  for (;;) {
    const value = get()

    if (value) {
      return value
    }

    await pause(50)
  }
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
