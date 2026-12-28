import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  ContextMenuShortcut
} from "@buildkitgg/shadcn"
import {
  boardTarget,
  type ComponentLibrary,
  type ContainerKind,
  type DesignNode,
  editInner,
  layerOnBoard,
  locateNode,
  nodeLabel,
  nodeOnBoard,
  type ProjectRoute,
  routeOutline,
  type RouteOutlineItem,
  toggleHidden
} from "@parity-app/core"
import {
  boardComponentNode,
  activeState,
  branchIds,
  closedTree,
  designsSelection,
  expandedRows,
  folderId,
  folderIds,
  type FolderRow,
  folderTree,
  kindName,
  layerRowId,
  layersSelection,
  readLayersDrag,
  revealIds,
  revealRows,
  searchRows,
  selectedDesigns,
  selectedNodes,
  siblingIds,
  toggleRow,
  toggleRows,
  type LockSource,
  lockSource,
  refsSelection,
  setDesignLocked,
  toggleLockedLayers,
  type TreeRow,
  treeRows
} from "@parity-app/editor"
import { containerEntry, reorderContainer, updateContainer } from "@parity-app/multiplayer"
import { useVirtualizer } from "@tanstack/react-virtual"
import {
  ChevronRight,
  CornerDownRight,
  Folder,
  ChevronsDownUp,
  Eye,
  EyeOff,
  LayoutTemplate,
  Lock,
  LockOpen,
  Plus,
  MonitorSmartphone,
  OctagonAlert,
  PenLine,
  StickyNote,
  TriangleAlert
} from "lucide-react"
import {
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react"
import { componentBoardsFile } from "../canvas/component-boards.ts"
import { useProject } from "../canvas/context.ts"
import { DesignIcon, designColor, focusOnMount, kindColors, layerLabel, nodeColor, NodeIcon } from "../canvas/kinds.tsx"
import { moveLayers, type MoveTarget } from "../canvas/layer-drag.ts"
import {
  landingLabel,
  pageLandings,
  type PageGroupPlace,
  type RouteListing,
  routeListing,
  routePagesFile,
  routePageTarget,
  routeRef,
  selectedPageGroup
} from "../canvas/route-pages.ts"
import {
  isStoryBounds,
  screensGroupId,
  screensLook,
  stateNouns,
  storyPlaces,
  storyScreensFile
} from "../canvas/story-screens.ts"
import { useExtensions } from "../extensions.ts"
import { useLayerFailure } from "../failures-store.ts"
import { type ContainerEntry, projectLibrary, useContainerEntries, useNotes } from "../project-doc.ts"
import { useHover, useRenameRequest, useSelection } from "../selection.ts"
import { useStore } from "../store.ts"
import { actions, commandsFor } from "./actions.ts"
import { type ApiLine, ApiRouteLine, MarkAsApiItem, selectedApiRoute, useProjectRoutes } from "./ApiRoutes.tsx"
import { SearchField } from "./AssetsPanel.tsx"
import { iconFor } from "./command-icons.ts"
import { componentOffers, layerOffers, pageOffers } from "./command-offers.ts"
import { showConsole } from "./ConsolePanel.tsx"
import { Hint } from "./Hint.tsx"
import { IconButton } from "./IconButton.tsx"
import { renameAndRecord } from "./inspector-events.ts"
import { keymap } from "./keymap.ts"
import { layerComponent } from "./layer-kind.ts"
import { type LayersRow, layersMenu, rowSelection } from "./layers-menu.ts"
import { Name, NameInput } from "./Name.tsx"
import { OfferMenuItems } from "./OfferMenuItems.tsx"
import { GroupLabel } from "./PanelSection.tsx"
import { readFromCode } from "./read-from-code.ts"
import { revealSelection } from "./reveal.ts"

type Row = TreeRow<ContainerEntry>

/**
 * What a Layers panel lists: the app's pages, by route, its components' boards, its stories, by file, or the designs and
 * notes.
 */
export type LayerPart = "pages" | "components" | "stories" | "designs"

/** Where dragged layers or designs would land relative to a row: just above it, just below it, or inside it. */
type DropPosition = "before" | "after" | "inside"

/** The drag data types for layers and designs dragged in the Layers panel. An instance's slot takes layers too. */
export const layersMime = "application/x-parity-layers"
const designMime = "application/x-parity-design"

/** A component's board opens straight to what the component draws, since the board is the component. */
function boardOpensTo(entry: ContainerEntry): DesignNode | undefined {
  return entry.path === componentBoardsFile ? boardComponentNode(entry.container) : undefined
}

interface Group {
  id: string
  title: string
  kind: "component" | "screen" | "frame"
  /** What its + makes; the app's routes have none, since they're read from its code. */
  command?: "newComponent" | "newScreen" | "frame"
  none: string
  entries: ContainerEntry[]
  /** The folders each design is listed in, as a provider lists its stories, for a group listed as a tree of them. */
  folderOf?: (entry: ContainerEntry) => readonly string[]
}

/**
 * What the tree draws, top to bottom: each group's heading, its rows (or, with none, a row that makes the first), and a
 * gap after it. Only the lines in view are drawn, so a project of thousands of layers costs what a small one does.
 */
type Line =
  | { type: "heading" | "empty"; key: string; group: Group }
  | { type: "apiHeading"; key: string }
  | { type: "api"; key: string; api: ApiLine }
  | { type: "row"; key: string; row: Row; level: number; parent?: string }
  | { type: "folder"; key: string; folder: FolderRow; layout?: PageGroupPlace }
  | { type: "gap" | "none"; key: string }

const lineHeights: Record<Line["type"], number> = {
  heading: 28,
  empty: 28,
  apiHeading: 28,
  api: 28,
  row: 28,
  folder: 28,
  gap: 8,
  none: 28
}

/** What a route layout's folder is listed under, which its id starts with. */
const routesScope = "routes"

/** What the folders of API routes, and API routes that hold others, are listed under (PAR-1185). */
const apiScope = "api"

/**
 * The expansion id that closes a route layout's folder: they're open until closed, so the app's pages show in their
 * tree from the start.
 */
function closedRouteFolder(id: string): string {
  return `closed:${id}`
}

/**
 * The app's pages as Layers lists them, in their tree (PAR-1076): each page under the page above it, and a layout with no
 * page of its own as a folder holding its pages, which closes. A page that isn't in the tree, as the only page of an app,
 * comes after it at the top.
 */
function routeLines(
  listing: readonly RouteListing[],
  entries: readonly ContainerEntry[],
  rowsOf: (designs: readonly ContainerEntry[]) => Row[],
  expanded: ReadonlySet<string>
): Line[] {
  const lines: Line[] = []
  const folderOf = (key: string | undefined) => (key === undefined ? undefined : folderId(routesScope, [key]))
  // Where each item is among the ones beside it, under the same item above.
  const above: (string | undefined)[] = []
  const counts = new Map<string | undefined, number>()

  const placed = listing.map((item) => {
    above[item.level] = item.key
    const parent = item.level > 0 ? above[item.level - 1] : undefined
    const position = (counts.get(parent) ?? 0) + 1
    counts.set(parent, position)

    return { item, parent, position }
  })

  let closedAt: number | undefined

  for (const { item, parent, position } of placed) {
    if (closedAt !== undefined && item.level > closedAt) {
      continue
    }

    closedAt = undefined

    if (item.group) {
      const id = folderId(routesScope, [item.key])
      const open = !expanded.has(closedRouteFolder(id))

      const folder: FolderRow = {
        type: "folder",
        id,
        label: item.group.name,
        level: item.level,
        expanded: open,
        position,
        siblings: counts.get(parent) ?? 1
      }

      const inside = folderOf(item.parent)

      if (inside) {
        folder.parent = inside
      }

      lines.push({ type: "folder", key: id, folder, layout: item.group })

      if (!open) {
        closedAt = item.level
      }

      continue
    }

    const entry = entries.find((each) => each.key === item.key)

    if (entry) {
      const parentFolder = folderOf(item.parent)

      lines.push(
        ...rowsOf([entry]).map((row): Line =>
          parentFolder
            ? { type: "row", key: row.id, row, level: item.level, parent: parentFolder }
            : { type: "row", key: row.id, row, level: item.level }
        )
      )
    }
  }

  const listed = new Set(listing.map((item) => item.key))
  const rest = entries.filter((entry) => !listed.has(entry.key))

  lines.push(...rowsOf(rest).map((row): Line => ({ type: "row", key: row.id, row, level: 0 })))

  return lines
}

/**
 * The app's API routes as Layers lists them, nested by their URLs (PAR-1185): a folder for URL parts routes share, and
 * a route that holds the routes under its URL, which opens. Both are open until closed, as a route layout's folder is,
 * and a search opens everything it found.
 */
function apiRouteLines(
  items: readonly RouteOutlineItem<ProjectRoute>[],
  expanded: ReadonlySet<string>,
  searching: boolean,
  level = 0,
  parent?: string
): Line[] {
  return items.flatMap((item, index): Line[] => {
    const id = folderId(apiScope, [item.key])
    const open = searching || !expanded.has(closedRouteFolder(id))
    const inside = open ? apiRouteLines(item.items, expanded, searching, level + 1, id) : []
    const place = { level, position: index + 1, siblings: items.length }

    if (!item.route) {
      const folder: FolderRow = { type: "folder", id, label: item.label, expanded: open, ...place }

      if (parent !== undefined) {
        folder.parent = parent
      }

      return [{ type: "folder", key: id, folder }, ...inside]
    }

    const api: ApiLine = { route: item.route, label: item.label, ...place }

    if (parent !== undefined) {
      api.parent = parent
    }

    if (item.items.length > 0) {
      api.opens = { id, expanded: open }
    }

    return [{ type: "api", key: `api:${item.route.id}`, api }, ...inside]
  })
}

/** The folder, or the API route that opens, a line is in, or undefined at the top. */
function folderOfLine(line: Line): string | undefined {
  if (line.type === "folder") {
    return line.folder.parent
  }

  if (line.type === "api") {
    return line.api.parent
  }

  return line.type === "row" ? line.parent : undefined
}

/**
 * Every design in the project as a tree, Figma style: components, then screens, at the top level, their layers
 * nested inside. Selecting, hovering and renaming here act on the canvas too. Each group's heading has a + that makes a
 * new one, always showing, with its keys in the tooltip; an empty group's row is a button that makes
 * the first one (PAR-546). A search above the tree finds layers and designs by name, and Collapse all closes every
 * row. Only the rows in view are drawn (PAR-187). Pages' Layers lists the app's routes, Components' the boards, Stories'
 * the story files, and Screens' the rest (lens-layout.md).
 */
export function LayerTree() {
  return <LayerList part="designs" />
}

/** Pages' Layers: the app's routes, and their pages' layers. */
export function RouteLayerTree() {
  return <LayerList part="pages" />
}

/** Components' Layers: the project's components on their boards, and their layers. */
export function ComponentLayerTree() {
  return <LayerList part="components" />
}

/** Stories' Layers: the project's story files, in folders by their titles, and their stories. */
export function StoryLayerTree() {
  return <LayerList part="stories" />
}

function LayerList({ part }: { part: LayerPart }) {
  const session = useProject()
  const { selection } = session
  const entries = useContainerEntries(session)
  const notes = useNotes(session)
  const selected = useSelection(selection)
  const hover = useHover(selection)
  const routes = useProjectRoutes(session)
  const apiRoutes = useMemo(() => routes.filter((route) => route.kind === "api"), [routes])
  const pickedApi = selectedApiRoute(routes, selected)?.id
  const [expansion, setExpansion] = useState(closedTree)
  const expanded = useMemo(() => expandedRows(expansion), [expansion])
  const [renaming, setRenaming] = useState<string>()
  const [query, setQuery] = useState("")
  const search = query.trim()
  const scrollRef = useRef<HTMLDivElement>(null)
  const treeRef = useRef<HTMLDivElement>(null)

  // Edit > Rename on a layer renames it here; a design's own name is renamed on its title, on the canvas.
  const renameRequest = useRenameRequest(selection)
  const [renameHandled, setRenameHandled] = useState(() => selection.getRename()?.id)

  if (renameRequest && renameRequest.id !== renameHandled) {
    setRenameHandled(renameRequest.id)

    if (renameRequest.node && !readFromCode(renameRequest.design.split("#")[0] ?? "")) {
      setRenaming(layerRowId(renameRequest.design, renameRequest.node))
    }
  }

  // The project's story files are listed in folders, as their provider gives them: a group's for each part of a file's
  // title but its last, which is the file's own name.
  const places = useMemo(() => storyPlaces(session.info), [session.info])
  // A folder picked with the keys or a click, which the keys move from until a row is picked instead.
  const [activeFolder, setActiveFolder] = useState<string>()

  // Revealing a new selection: its design and every ancestor of its layers open up. Selected anywhere but here, the
  // rows opened for the last selection close again. Adjusted while rendering, since it follows from the selection
  // rather than from anything outside React.
  const selectionKey = `${selected.design ?? ""}/${selectedNodes(selected).join(",")}`
  const [revealed, setRevealed] = useState<string>()
  const [pickedHere, setPickedHere] = useState<string>()

  if (revealed !== selectionKey) {
    setRevealed(selectionKey)
    setPickedHere(undefined)
    setActiveFolder(undefined)
    const entry = selected.design ? containerEntry(session.doc, selected.design) : undefined

    if (entry) {
      const place = entry.path === storyScreensFile ? places.get(entry.container.id) : undefined

      const ids = [
        ...(place ? folderIds(screensGroupId(session.info, entry.container.id), place.folders) : []),
        ...revealIds(entry, selectedNodes(selected), projectLibrary(session))
      ]

      const next = revealRows(expansion, ids, pickedHere === selectionKey)

      if (next !== expansion) {
        setExpansion(next)
      }
    }
  }

  // Each lens's Layers lists what its canvas draws: Pages' the app's routes, Components' the boards, Stories' the story
  // files, and Screens' the screens designed for the app, then frames (PAR-1076).
  const groups = useMemo((): Group[] => {
    const routes = entries.filter((entry) => entry.path === routePagesFile)

    const stories = entries.filter((entry) => entry.path === storyScreensFile)

    const screens = entries.filter(
      (entry) =>
        entry.path !== routePagesFile &&
        entry.path !== storyScreensFile &&
        (!entry.container.kind || entry.container.kind === "screen")
    )

    const components = entries.filter((entry) => entry.path === componentBoardsFile)

    const frames = entries.filter(
      (entry) =>
        entry.container.kind === "frame" && entry.path !== componentBoardsFile && entry.path !== storyScreensFile
    )

    const listed: Group[] = []

    // Pages lists the app's routes, as its router says, and nothing else.
    if (part === "pages") {
      return [{ id: "routes", title: "Routes", kind: "screen", none: "No routes yet.", entries: routes }]
    }

    // Components lists the project's components on their boards, drawn from its code, so there's nothing to add.
    if (part === "components") {
      return [
        { id: "components", title: "Components", kind: "component", none: "No components yet.", entries: components }
      ]
    }

    // Stories lists the project's stories, a group for each tool they're read from, named as its extension's manifest
    // says (PAR-1131). They're read from the tool's files, so there's nothing to add.
    if (part === "stories") {
      const storyGroups = Map.groupBy(stories, (entry) => screensGroupId(session.info, entry.container.id))

      return storyGroups.size === 0
        ? [{ id: "stories", title: "Stories", kind: "screen", none: "No stories yet.", entries: [] }]
        : [...storyGroups].map(([id, grouped]): Group => ({
            id,
            title: screensLook(session.info, grouped[0]!.container.id)?.group ?? "Stories",
            kind: "screen",
            none: "",
            entries: grouped,
            folderOf: (entry) => places.get(entry.container.id)?.folders ?? []
          }))
    }

    listed.push({
      id: "screens",
      title: "Screens",
      kind: "screen",
      command: "newScreen",
      none: "No screens yet.",
      entries: screens
    })

    // Frames are listed once there are some; the frame tool draws them on the canvas.
    if (frames.length > 0) {
      listed.push({ id: "frames", title: "Frames", kind: "frame", command: "frame", none: "", entries: frames })
    }

    return listed
  }, [entries, places, session.info, part])

  const library = projectLibrary(session)

  const { rows, lines } = useMemo(() => {
    const label = (entry: ContainerEntry, node?: DesignNode) =>
      node ? layerLabel(node, entries, library, session.info.libraries) : entry.container.name

    const all: Row[] = []
    const list: Line[] = []

    // The app's API routes come under its pages, in Pages' Layers (PAR-1174), nested by their URLs (PAR-1185). They draw
    // nothing, so each is a line of its own rather than a design's row. A search finds them by path, in the folders
    // they're in.
    const apiListed = part === "pages" ? apiRoutes : []

    const apiFound = search
      ? apiListed.filter((route) => route.path.toLowerCase().includes(search.toLowerCase()))
      : apiListed

    const apiLines: Line[] =
      apiFound.length === 0
        ? []
        : [
            { type: "apiHeading", key: "heading:api" },
            ...apiRouteLines(routeOutline(apiFound), expanded, !!search),
            { type: "gap", key: "gap:api" }
          ]

    for (const group of groups) {
      const rowsOf = (designs: readonly ContainerEntry[]) =>
        search
          ? searchRows(designs, search, label, library, boardOpensTo)
          : treeRows(designs, expanded, library, boardOpensTo)

      const folderOf = group.folderOf
      const listing = group.id === "routes" && !search ? routeListing(session.info.id) : undefined

      let shown: Line[]

      if (listing) {
        shown = routeLines(listing, group.entries, rowsOf, expanded)
      } else if (folderOf) {
        shown = folderTree(group.entries, { scope: group.id, folderOf, rowsOf, expanded, searching: !!search }).map(
          (line): Line =>
            line.type === "folder"
              ? { type: "folder", key: line.id, folder: line }
              : { type: "row", key: line.row.id, row: line.row, level: line.level, parent: line.parent }
        )
      } else {
        shown = rowsOf(group.entries).map((row): Line => ({ type: "row", key: row.id, row, level: 0 }))
      }

      const found = shown.flatMap((line) => (line.type === "row" ? [line.row] : []))

      if (search && shown.length === 0) {
        continue
      }

      list.push({ type: "heading", key: `heading:${group.id}`, group })

      if (group.entries.length === 0) {
        list.push({ type: "empty", key: `empty:${group.id}`, group })
      }

      list.push(...shown)

      list.push({ type: "gap", key: `gap:${group.id}` })
      all.push(...found)
    }

    list.push(...apiLines)

    if (search && all.length === 0 && apiFound.length === 0) {
      list.push({ type: "none", key: "none" })
    }

    return { rows: all, lines: list }
  }, [groups, apiRoutes, expanded, search, entries, library, session.info.libraries, session.info.id, part])

  const lineIndex = useMemo(() => new Map(lines.map((line, index) => [line.key, index])), [lines])

  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => lineHeights[lines[index]!.type],
    getItemKey: (index) => lines[index]!.key,
    paddingStart: 8,
    // Ten rows either side, so a row just out of view is there to drag onto or to scroll to.
    overscan: 10,
    // The panel's size before it's measured, so its first frame already draws the rows in view.
    initialRect: { width: 256, height: 900 }
  })

  const scrollToRow = (id: string) => {
    const index = lineIndex.get(id)

    if (index !== undefined) {
      virtualizer.scrollToIndex(index, { align: "auto" })
    }
  }

  const toggle = (id: string, open?: boolean) => setExpansion((current) => toggleRow(current, id, open))

  // A route layout's folder, and an API route's folder or route that holds others, is open until it's closed, so it's
  // opened by taking its closing away.
  const toggleFolder = (id: string, open?: boolean) =>
    id.startsWith(folderId(routesScope, [])) || id.startsWith(folderId(apiScope, []))
      ? toggle(closedRouteFolder(id), open === undefined ? undefined : !open)
      : toggle(id, open)

  const pickedGroup = selectedPageGroup(session.id, selected)

  // Alt+click on an arrow opens or closes the row with everything inside it, as Finder does.
  const toggleBranch = (row: Row) =>
    setExpansion((current) => toggleRows(current, branchIds(row, projectLibrary(session)), !row.expanded))

  /**
   * A click selects the row. Ctrl or Cmd adds it to the selection or takes it out; Shift selects every row between it
   * and the last one picked, among the same design's layers or among designs.
   */
  const select = (row: Row, event?: MouseEvent | KeyboardEvent) => {
    setActiveFolder(undefined)
    pick(row, event)
    // Selected here, the rows opened for the last selection stay open, so none moves under the pointer.
    setPickedHere(`${selection.get().design ?? ""}/${selectedNodes(selection.get()).join(",")}`)
  }

  const pick = (row: Row, event?: MouseEvent | KeyboardEvent) => {
    const toggle = !!event && (event.ctrlKey || event.metaKey)
    const range = !!event && event.shiftKey
    const layer = row.path !== undefined && row.path !== row.design.container.root.id ? row.path : undefined

    if ((toggle || range) && layer && selected.design === row.design.key && selected.node) {
      const ids = selectedNodes(selected)

      if (toggle) {
        const next = ids.includes(layer) ? ids.filter((id) => id !== layer) : [...ids, layer]
        selection.set(layersSelection(row.design.key, next, selected))
      } else {
        const from = rows.findIndex((candidate) => candidate.id === layerRowId(row.design.key, selected.node!))
        const to = rows.indexOf(row)

        const between = rows
          .slice(Math.min(from, to), Math.max(from, to) + 1)
          .filter((candidate) => candidate.design === row.design && candidate.path && candidate.depth > 1)
          .map((candidate) => candidate.path!)

        selection.set(layersSelection(row.design.key, [...between.filter((id) => id !== layer), layer], selected))
      }

      return
    }

    if ((toggle || range) && !row.node && selectedDesigns(selected).length > 0) {
      const keys = selectedDesigns(selected)
      const key = row.design.key

      if (toggle) {
        selection.set(designsSelection(keys.includes(key) ? keys.filter((other) => other !== key) : [...keys, key]))
      } else {
        const designRows = rows.filter((candidate) => candidate.depth === 0)
        const from = designRows.findIndex((candidate) => candidate.design.key === selected.design)
        const to = designRows.indexOf(row)

        const between = designRows
          .slice(Math.min(from, to), Math.max(from, to) + 1)
          .map((candidate) => candidate.design.key)

        selection.set(designsSelection([...between.filter((other) => other !== key), key]))
      }

      return
    }

    selection.set(row.path ? { design: row.design.key, node: row.path } : { design: row.design.key })
    revealSelection(session)
  }

  let selectedRow: string | undefined

  if (selected.design) {
    selectedRow = selected.node ? layerRowId(selected.design, selected.node) : selected.design
  }

  const selectedRows = new Set([
    ...(selected.design ? selectedNodes(selected).map((id) => layerRowId(selected.design!, id)) : []),
    ...selectedDesigns(selected)
  ])

  // Something selected elsewhere, on the canvas or by an agent, scrolls into view here if it's out of sight. Selecting
  // in the tree itself leaves the scroll alone. Runs once the reveal above has opened the row's ancestors.
  useEffect(() => {
    if (!selectedRow || treeRef.current?.contains(document.activeElement)) {
      return
    }

    scrollToRow(selectedRow)
    // Only a new selection, or rows opening or closing, can take it out of view.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRow, expanded])

  // Dragging layers: where they'd land shows as a line between rows, or a ring around a layout to drop into. A design
  // dragged among the designs of its group goes before or after another in its file, the order the tree lists them in.
  const [dropAt, setDropAt] = useState<{ row: string; position: DropPosition }>()
  const [draggedDesign, setDraggedDesign] = useState<Row>()

  const dragStart = (row: Row, event: DragEvent) => {
    if (!row.node && !search) {
      setDraggedDesign(row)
      event.dataTransfer.effectAllowed = "move"
      event.dataTransfer.setData(designMime, row.design.key)

      return
    }

    if (!row.node || row.depth < 2 || row.within.length > 0) {
      event.preventDefault()

      return
    }

    // The selection stays put while a row is dragged, so the inspector keeps what it shows, as an instance's slot to
    // drop it on (PAR-1046); a drop in Layers selects what moved.
    const inSelection = selected.design === row.design.key && selectedNodes(selected).includes(row.node.id)
    const ids = inSelection ? selectedNodes(selected) : [row.node.id]

    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData(layersMime, JSON.stringify({ design: row.design.key, ids }))
  }

  const dropPosition = (row: Row, event: DragEvent): DropPosition | undefined => {
    const rect = event.currentTarget.getBoundingClientRect()
    const y = (event.clientY - rect.top) / rect.height

    if (event.dataTransfer.types.includes(designMime)) {
      const dragged = draggedDesign?.design
      const group = (entry: ContainerEntry) => entry.container.kind ?? "screen"

      if (row.node || !dragged || dragged === row.design || dragged.path !== row.design.path) {
        return undefined
      }

      if (group(dragged) !== group(row.design)) {
        return undefined
      }

      return y < 0.5 ? "before" : "after"
    }

    if (!event.dataTransfer.types.includes(layersMime) || row.within.length > 0) {
      return undefined
    }

    const container = !row.node || row.node.type === "layout"

    if (row.depth <= 1) {
      return container ? "inside" : undefined
    }

    if (container && y > 0.25 && y < 0.75) {
      return "inside"
    }

    return y < 0.5 ? "before" : "after"
  }

  const dropTargetFor = (row: Row, position: DropPosition): MoveTarget | undefined => {
    const { root } = row.design.container

    if (position === "inside") {
      const parent = row.node ?? root

      if (parent.type !== "layout") {
        return undefined
      }

      return { design: row.design.key, parent: parent.id, index: parent.children.length }
    }

    const location = row.node ? locateNode(root, row.node.id) : undefined
    const parent = location?.ancestors.at(-1)

    if (!location || !parent) {
      return undefined
    }

    const target: MoveTarget = {
      design: row.design.key,
      parent: parent.id,
      index: location.index + (position === "after" ? 1 : 0)
    }

    if (location.slot) {
      target.slot = location.slot
    }

    return target
  }

  const drop = (row: Row, event: DragEvent) => {
    const position = dropPosition(row, event)
    setDropAt(undefined)

    if (!position) {
      return
    }

    event.preventDefault()

    if (event.dataTransfer.types.includes(designMime)) {
      if (draggedDesign && position !== "inside") {
        reorderContainer(session.doc, draggedDesign.design.key, row.design.key, position)
      }

      setDraggedDesign(undefined)

      return
    }

    const dragged = readLayersDrag(event.dataTransfer.getData(layersMime))

    if (!dragged) {
      return
    }

    const { design, ids } = dragged
    const source = containerEntry(session.doc, design)
    const target = dropTargetFor(row, position)

    if (source && target) {
      moveLayers(session, source, ids, target)
    }
  }

  // Hovering a design's row outlines its board on the canvas, as hovering the board itself does (`CanvasEditor.tsx`).
  const hoverRow = (row: Row, on: boolean) =>
    selection.setHover(on ? { design: row.design.key, node: row.path } : undefined)

  /** A key on a folder: Right opens it or goes into it, Left closes it or goes up, Enter and Space open or close it. */
  const folderKeyDown = (
    event: KeyboardEvent,
    folder: FolderRow,
    next: Line | undefined,
    go: (target: Line | undefined) => void,
    folderLine: (id: string | undefined) => Line | undefined,
    previous: Line | undefined
  ) => {
    if (event.key === "ArrowDown") {
      go(next)
    } else if (event.key === "ArrowUp") {
      go(previous)
    } else if (event.key === "ArrowRight") {
      event.preventDefault()

      if (!folder.expanded && !search) {
        toggleFolder(folder.id, true)
      } else if (next && folderOfLine(next) === folder.id) {
        go(next)
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()

      if (folder.expanded && !search) {
        toggleFolder(folder.id, false)
      } else {
        go(folderLine(folder.parent))
      }
    } else if ((event.key === "Enter" || event.key === " ") && !search) {
      event.preventDefault()
      toggleFolder(folder.id)
    }
  }

  /** A key on an API route: Right opens one that holds others or goes into it, Left closes it or goes up. */
  const apiKeyDown = (
    event: KeyboardEvent,
    api: ApiLine,
    next: Line | undefined,
    go: (target: Line | undefined) => void,
    folderLine: (id: string | undefined) => Line | undefined,
    previous: Line | undefined
  ) => {
    if (event.key === "ArrowDown") {
      go(next)
    } else if (event.key === "ArrowUp") {
      go(previous)
    } else if (event.key === "ArrowRight") {
      event.preventDefault()

      if (api.opens && !api.opens.expanded && !search) {
        toggleFolder(api.opens.id, true)
      } else if (api.opens && next && folderOfLine(next) === api.opens.id) {
        go(next)
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()

      if (api.opens?.expanded && !search) {
        toggleFolder(api.opens.id, false)
      } else {
        go(folderLine(api.parent))
      }
    }
  }

  // Selecting an API route, by a click or the keys, keeps focus on the tree, as a folder's click does, so the keys act
  // on what's highlighted rather than on the row last clicked.
  const selectApi = (route: ProjectRoute) => {
    setActiveFolder(undefined)
    selection.set(refsSelection([routeRef(session.info, route.id)]))
    treeRef.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    // A heading's + and an empty group's row keep their keys, so Enter makes a new one rather than renaming.
    const from = event.target

    if (from instanceof Element && from.closest("button") && !from.closest("[role=treeitem]")) {
      return
    }

    // The keys move through rows, folders and API routes alike, from the folder picked, else from the row or API
    // route selected.
    const items = lines.filter((line) => line.type === "row" || line.type === "folder" || line.type === "api")

    const folderLine = (id: string | undefined) =>
      id === undefined
        ? undefined
        : items.find(
            (line) => (line.type === "folder" && line.key === id) || (line.type === "api" && line.api.opens?.id === id)
          )

    const picked = activeFolder ? folderLine(activeFolder) : undefined

    const itemIndex = picked
      ? items.indexOf(picked)
      : items.findIndex(
          (line) =>
            (line.type === "row" && line.row.id === selectedRow) ||
            (line.type === "api" && line.api.route.id === pickedApi)
        )

    const item = items[itemIndex]

    const go = (target: Line | undefined) => {
      if (target?.type === "folder") {
        event.preventDefault()
        setActiveFolder(target.key)
        scrollToRow(target.key)
      } else if (target?.type === "row") {
        event.preventDefault()
        select(target.row)
        scrollToRow(target.row.id)
      } else if (target?.type === "api") {
        event.preventDefault()
        selectApi(target.api.route)
        scrollToRow(target.key)
      }
    }

    if (item?.type === "folder") {
      folderKeyDown(event, item.folder, items[itemIndex + 1], go, folderLine, items[itemIndex - 1])

      return
    }

    if (item?.type === "api") {
      apiKeyDown(event, item.api, items[itemIndex + 1], go, folderLine, items[itemIndex - 1])

      return
    }

    const index = rows.findIndex((row) => row.id === selectedRow)
    const row = rows[index]

    if (!row || item?.type !== "row") {
      return
    }

    const move = (target: Row | undefined) => {
      if (!target) {
        return
      }

      event.preventDefault()
      select(target)
      scrollToRow(target.id)
    }

    if (event.key === "ArrowDown") {
      go(items[itemIndex + 1])
    } else if (event.key === "ArrowUp") {
      go(items[itemIndex - 1])
    } else if (event.key === "ArrowRight") {
      event.preventDefault()

      // A search opens what it found and nothing else, so the arrows only move through it.
      if (row.hasChildren && !row.expanded && !search) {
        toggle(row.id, true)
      } else {
        move(rows[index + 1]?.depth === row.depth + 1 ? rows[index + 1] : undefined)
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()

      if (row.hasChildren && row.expanded && !search) {
        toggle(row.id, false)
      } else if (row.depth === 0) {
        // A design in a folder goes up to its folder.
        go(folderLine(item.parent))
      } else {
        move(rows.slice(0, index).findLast((candidate) => candidate.depth < row.depth))
      }
    } else if (event.key === "*") {
      // As in any tree, * opens the row and every row beside it, in its own group.
      event.preventDefault()
      const group = (candidate: Row) => candidate.design.container.kind ?? "screen"
      const among = rows.filter((candidate) => group(candidate) === group(row))

      if (!search) {
        setExpansion((current) => toggleRows(current, siblingIds(among, among.indexOf(row)), true))
      }
    } else if (event.key === "F2" || event.key === "Enter") {
      event.preventDefault()

      if (row.within.length === 0) {
        setRenaming(row.id)
      }
    }
  }

  // Each row is drawn again only when what it shows changes, so its handlers come from one object that never changes,
  // whose methods call this render's.
  const latest = useRef<RowActions>(null)
  useLayoutEffect(() => {
    latest.current = {
      dragStart,
      dragOver: (row, event) => {
        const position = dropPosition(row, event)

        if (!position) {
          return
        }

        event.preventDefault()
        event.dataTransfer.dropEffect = "move"

        if (dropAt?.row !== row.id || dropAt.position !== position) {
          setDropAt({ row: row.id, position })
        }
      },
      dragLeave: (row) => setDropAt((current) => (current?.row === row.id ? undefined : current)),
      drop,
      dragEnd: () => {
        setDropAt(undefined)
        setDraggedDesign(undefined)
      },
      toggle: (row, branch) => (branch ? toggleBranch(row) : toggle(row.id)),
      select,
      hover: hoverRow,
      // A layer inside an instance keeps its component's name, and one read from the project's code keeps its own.
      rename: (row) => row.within.length === 0 && !readFromCode(row.design.path) && setRenaming(row.id),
      renamed: (row, name) => {
        setRenaming(undefined)

        if (name !== undefined) {
          rename(session, row, name)
        }
      }
    }
  })

  const [rowActions] = useState((): RowActions => ({
    dragStart: (row, event) => latest.current?.dragStart(row, event),
    dragOver: (row, event) => latest.current?.dragOver(row, event),
    dragLeave: (row) => latest.current?.dragLeave(row),
    drop: (row, event) => latest.current?.drop(row, event),
    dragEnd: () => latest.current?.dragEnd(),
    toggle: (row, branch) => latest.current?.toggle(row, branch),
    select: (row, event) => latest.current?.select(row, event),
    hover: (row, on) => latest.current?.hover(row, on),
    rename: (row) => latest.current?.rename(row),
    renamed: (row, name) => latest.current?.renamed(row, name)
  }))

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 pr-2">
        <div className="flex-1">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search layers"
            onKeyDown={(event) => {
              // Escape clears a search before it does anything else.
              if (event.key !== "Escape" || !query) {
                return
              }

              event.stopPropagation()
              setQuery("")
            }}
          />
        </div>
        <IconButton label="Collapse all" onClick={() => setExpansion(closedTree)} className="mt-2 size-8">
          <ChevronsDownUp />
        </IconButton>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div
          ref={treeRef}
          className="flex flex-col pb-2 text-sm"
          role="tree"
          aria-label="Layers"
          tabIndex={0}
          onKeyDown={onKeyDown}
        >
          <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const line = lines[item.index]!

              return (
                <div
                  key={item.key}
                  className="absolute top-0 left-0 w-full"
                  style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                >
                  {line.type === "heading" && <GroupHeading group={line.group} />}
                  {line.type === "apiHeading" && (
                    <div className="flex h-7 items-center pr-1.5 pl-3 text-xs text-muted-foreground">
                      <GroupLabel className="flex-1">API routes</GroupLabel>
                    </div>
                  )}
                  {line.type === "api" && (
                    <ApiRouteLine
                      line={line.api}
                      selected={pickedApi === line.api.route.id}
                      searching={!!search}
                      onSelect={() => selectApi(line.api.route)}
                      onToggle={() => line.api.opens && toggleFolder(line.api.opens.id)}
                    />
                  )}
                  {line.type === "empty" && <EmptyGroup group={line.group} />}
                  {line.type === "none" && (
                    <p className="flex h-7 items-center px-3 text-xs text-muted-foreground">
                      No layers or designs match &ldquo;{search}&rdquo;
                    </p>
                  )}
                  {line.type === "folder" && (
                    <FolderLine
                      folder={line.folder}
                      layout={line.layout}
                      active={activeFolder === line.folder.id}
                      picked={line.layout !== undefined && pickedGroup === line.layout.key}
                      searching={!!search}
                      onClick={() => {
                        setActiveFolder(line.folder.id)

                        // A layout's folder selects its route, and so its group on the canvas, which it brings into
                        // view; its arrow opens or closes it.
                        if (line.layout) {
                          selection.set(refsSelection([routeRef(session.info, line.layout.route)]))
                          revealSelection(session)
                        } else {
                          toggleFolder(line.folder.id)
                        }

                        treeRef.current?.focus()
                      }}
                      onToggle={() => toggleFolder(line.folder.id)}
                    />
                  )}
                  {line.type === "row" && (
                    <LayerRow
                      row={line.row}
                      level={line.level}
                      story={
                        line.row.design.path === storyScreensFile && !!line.row.node && isStoryBounds(line.row.node.id)
                      }
                      label={
                        line.row.node
                          ? layerLabel(line.row.node, entries, library, session.info.libraries)
                          : line.row.design.container.name
                      }
                      searching={!!search}
                      selected={selectedRows.has(line.row.id)}
                      dropPosition={dropAt?.row === line.row.id ? dropAt.position : undefined}
                      hovered={hover?.design === line.row.design.key && hover.node === line.row.path}
                      renaming={renaming === line.row.id}
                      library={library}
                      handlers={rowActions}
                    />
                  )}
                </div>
              )
            })}
          </div>
          {part === "designs" && notes.length > 0 && !search && (
            <div className="mb-2">
              <GroupLabel as="div" className="px-3 py-1">
                Text on the canvas
              </GroupLabel>
              {notes.map((note) => (
                <button
                  key={note.key}
                  type="button"
                  onClick={() => {
                    selection.set({ note: note.key })
                    revealSelection(session)
                  }}
                  className={`flex h-7 w-full items-center gap-2 px-3 text-left hover:bg-accent/50 ${
                    selected.note === note.key ? "bg-accent" : ""
                  }`}
                >
                  <StickyNote className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{note.note.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** The + for frames picks the frame tool, to draw one; the others make a design. */
function addDesign(session: Session, kind: ContainerKind): void {
  if (kind === "frame") {
    void actions.frame.run("panel", { session })
  } else {
    void actions[kind === "screen" ? "newScreen" : "newComponent"].run("panel", { session })
  }
}

/** A group's heading: its title, a group label, and a + that makes a new one. */
function GroupHeading({ group }: { group: Group }) {
  const session = useProject()

  return (
    // Positioned, so nothing in it is ever placed against the window, which made the page taller (PAR-424).
    <div className="relative flex h-7 items-center gap-1 pr-1.5 pl-3 text-xs text-muted-foreground">
      <GroupLabel className="flex-1">{group.title}</GroupLabel>
      {group.command && (
        <IconButton
          label={keymap[group.command].label}
          shortcut={group.command}
          onClick={() => addDesign(session, group.kind)}
          className="size-6"
        >
          <Plus />
        </IconButton>
      )}
    </div>
  )
}

/**
 * A folder's row: a folder for a group, and a square split in four for a
 * component's, which holds the component's stories. A click opens or closes it. A route layout with no page of its own
 * is a folder of its pages, drawn as a layout, with an arrow where its index redirects; a click selects its group, and
 * its arrow opens or closes it.
 */
function FolderLine({
  folder,
  layout,
  active,
  picked,
  searching,
  onClick,
  onToggle
}: {
  folder: FolderRow
  layout?: PageGroupPlace | undefined
  /** Picked with the keys or a click, which the keys move from. */
  active: boolean
  /** Its layout's group is selected. */
  picked: boolean
  searching: boolean
  onClick: () => void
  onToggle: () => void
}) {
  const iconStyle = { color: layout ? kindColors.screen : "var(--muted-foreground)" }

  return (
    <div
      id={`layer-${folder.id}`}
      role="treeitem"
      aria-selected={picked}
      aria-expanded={folder.expanded}
      aria-level={folder.level + 1}
      aria-posinset={folder.position}
      aria-setsize={folder.siblings}
      tabIndex={-1}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          event.stopPropagation()
          onClick()
        }
      }}
      className={`relative flex h-7 cursor-default items-center gap-1.5 pr-2 ${picked ? "bg-accent" : "hover:bg-accent/40"} ${
        active ? "ring-1 ring-ring ring-inset" : ""
      }`}
      style={{ paddingLeft: 8 + folder.level * 14 }}
    >
      {Array.from({ length: folder.level }, (_, guide) => (
        <span
          key={guide}
          aria-hidden
          className="absolute inset-y-0 w-px bg-border/70"
          style={{ left: 15 + guide * 14 }}
        />
      ))}
      <span
        aria-hidden
        className={`grid size-4 shrink-0 place-items-center text-muted-foreground ${searching ? "invisible" : ""}`}
        onClick={(event) => {
          if (layout) {
            event.stopPropagation()
            onToggle()
          }
        }}
      >
        <ChevronRight className={`size-3.5 transition-transform ${folder.expanded ? "rotate-90" : ""}`} />
      </span>
      {layout && <LayoutTemplate className="size-3.5 shrink-0" style={iconStyle} />}
      {!layout && <Folder className="size-3.5 shrink-0" style={iconStyle} />}
      <Name className="min-w-0 flex-1">{folder.label}</Name>
      {layout?.redirect && (
        <Hint label={`Redirects to ${layout.redirect.name}`} wait>
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <CornerDownRight aria-hidden className="size-3" />
            <span className="sr-only">Redirects to</span>
            {layout.redirect.name}
          </span>
        </Hint>
      )}
    </div>
  )
}

/** An empty group's row: a button that makes its first design, or for a group read from code, that it's empty. */
function EmptyGroup({ group }: { group: Group }) {
  const session = useProject()

  // A group read from the project's code, as the routes and stories, has nothing to add, so it only says it's empty.
  if (!group.command) {
    return group.none ? (
      <p className="mx-1.5 flex h-7 items-center px-1.5 text-xs text-muted-foreground">{group.none}</p>
    ) : null
  }

  return (
    <button
      type="button"
      onClick={() => addDesign(session, group.kind)}
      className="group/empty mx-1.5 flex h-7 w-[calc(100%-0.75rem)] items-center gap-1 rounded-md px-1.5 text-left text-xs text-muted-foreground outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {group.none}{" "}
      <span
        className="font-medium underline-offset-2 group-hover/empty:underline"
        style={{ color: designColor(group.kind) }}
      >
        {keymap[group.command].label}
      </span>
    </button>
  )
}

/** What a row does, each given the row it's done to. */
interface RowActions {
  dragStart: (row: Row, event: DragEvent) => void
  dragOver: (row: Row, event: DragEvent) => void
  dragLeave: (row: Row) => void
  drop: (row: Row, event: DragEvent) => void
  dragEnd: () => void
  /** Opens or closes the row; with `branch`, everything inside it too. */
  toggle: (row: Row, branch?: boolean) => void
  select: (row: Row, event?: MouseEvent | KeyboardEvent) => void
  hover: (row: Row, on: boolean) => void
  rename: (row: Row) => void
  renamed: (row: Row, name: string | undefined) => void
}

interface LayerRowProps {
  row: Row
  /** How many folders it's in, which indent it as far again as its depth. */
  level: number
  /** A story's row, the layer around it in its file's design, which shows a story's bookmark. */
  story: boolean
  /** Its name as Layers shows it. */
  label: string
  /** A search is showing, which opens what it found itself. */
  searching: boolean
  selected: boolean
  hovered: boolean
  renaming: boolean
  dropPosition?: DropPosition
  /** The project's components, which a layer inside an instance is drawn from. */
  library: ComponentLibrary
  /** The same object for every row on every render, so a row that shows the same draws nothing again. */
  handlers: RowActions
}

/** Whether a row would show the same as it did, since rows are listed afresh whenever the tree changes. */
function sameRow(before: LayerRowProps, after: LayerRowProps): boolean {
  const [a, b] = [before.row, after.row]

  return (
    a.id === b.id &&
    a.node === b.node &&
    a.design.container === b.design.container &&
    a.depth === b.depth &&
    before.level === after.level &&
    before.story === after.story &&
    a.expanded === b.expanded &&
    a.hasChildren === b.hasChildren &&
    a.position === b.position &&
    a.siblings === b.siblings &&
    before.label === after.label &&
    before.searching === after.searching &&
    before.selected === after.selected &&
    before.hovered === after.hovered &&
    before.renaming === after.renaming &&
    before.dropPosition === after.dropPosition &&
    (a.within.length === 0 || before.library === after.library)
  )
}

const LayerRow = memo(function LayerRow({
  row,
  level,
  story,
  label,
  searching,
  selected,
  hovered,
  renaming,
  dropPosition,
  library,
  handlers
}: LayerRowProps) {
  const session = useProject()
  const { container } = row.design
  const state = activeState(container)
  // Inside an instance a layer is its component's, and drawn in the component's color, as the instance is.
  const inside = row.within.length > 0
  // A component's board shows as the component it draws.
  const board = row.design.path === componentBoardsFile
  let color = designColor(board ? "component" : container.kind)

  if (row.node) {
    color = inside ? kindColors.component : nodeColor(row.node)
  }

  const changed = row.path && state.overrides?.[row.path]
  // A layer whose component fails to draw in one of the design's frames, which its board's badge counts. Inside an
  // instance the canvas names it by its path.
  const failing = useLayerFailure(session.id, row.design.key, row.path ?? "")
  const failure = row.node ? failing : undefined
  const landings = useStore(pageLandings)
  const landed = row.node ? undefined : landings.get(row.design.key)
  const viewports = row.node ? Object.keys(row.node.responsive ?? {}) : []
  // Whether the board hides it in the state it shows, as Hide and Show read it: inside an instance, as this copy shows
  // it there.
  let hidden = false

  if (row.node && inside) {
    hidden = layerOnBoard(container, row.path!, library, state)?.hidden ?? false
  } else if (row.node) {
    hidden = nodeOnBoard(container, row.node, state).hidden ?? false
  }

  // The page itself can't be hidden; any layer inside it can, from its eye, in the state its board shows.
  const hideable = !!row.node && row.depth > 1
  // Layers inside an instance only show or hide; the rest of them is the component's, and the instance locks them.
  const draggable = !renaming && (row.depth === 0 ? !searching : hideable && !inside)
  // A design locks from its own row and a layer from its own, as Hide does; the page is locked with its design.
  const lockable = row.depth === 0 || (hideable && !inside)
  const lock = row.path ? lockSource(container, row.path) : designLock(container)
  let background = "hover:bg-accent/40"

  if (selected) {
    background = "bg-accent text-accent-foreground"
  } else if (hovered) {
    background = "bg-accent/40"
  }

  return (
    <ContextMenu
      onOpenChange={(open) => {
        // A right-click selects the row first, unless it's in the selection, as on the canvas.
        if (open) {
          session.selection.set(rowSelection(session.selection.get(), rowTarget(row)))
        }
      }}
    >
      <ContextMenuTrigger
        render={
          <div
            id={`layer-${row.id}`}
            role="treeitem"
            aria-selected={selected}
            aria-expanded={row.hasChildren ? row.expanded : undefined}
            aria-level={level + row.depth + 1}
            aria-posinset={row.position}
            aria-setsize={row.siblings}
            tabIndex={-1}
            draggable={draggable}
            onDragStart={(event) => handlers.dragStart(row, event)}
            onDragOver={(event) => handlers.dragOver(row, event)}
            onDragLeave={() => handlers.dragLeave(row)}
            onDrop={(event) => handlers.drop(row, event)}
            onDragEnd={() => handlers.dragEnd()}
            onClick={(event) => handlers.select(row, event)}
            onKeyDown={(event) => event.key === " " && handlers.select(row, event)}
            onDoubleClick={() => handlers.rename(row)}
            onPointerEnter={() => handlers.hover(row, true)}
            onPointerLeave={() => handlers.hover(row, false)}
            className={`group relative flex h-7 cursor-default items-center gap-1.5 pr-2 ${
              background
            } ${hidden ? "text-muted-foreground" : ""}`}
            style={{ paddingLeft: 8 + (level + row.depth) * 14 }}
          >
            {selected && <span className="absolute inset-y-0 left-0 w-0.5" style={{ background: color }} />}
            {dropPosition === "inside" && (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 rounded-sm border-2"
                style={{ borderColor: kindColors.layer }}
              />
            )}
            {(dropPosition === "before" || dropPosition === "after") && (
              <span
                aria-hidden
                className={`pointer-events-none absolute right-1 h-0.5 rounded-full ${
                  dropPosition === "before" ? "-top-px" : "-bottom-px"
                }`}
                style={{ left: 8 + (level + row.depth) * 14, background: row.node ? kindColors.layer : color }}
              />
            )}
            {Array.from({ length: level + row.depth }, (_, guide) => (
              <span
                key={guide}
                aria-hidden
                className="absolute inset-y-0 w-px bg-border/70"
                style={{ left: 15 + guide * 14 }}
              />
            ))}
            <button
              type="button"
              tabIndex={-1}
              aria-label={row.expanded ? "Collapse" : "Expand"}
              onClick={(event) => {
                event.stopPropagation()
                handlers.toggle(row, event.altKey)
              }}
              className={`grid size-4 shrink-0 place-items-center rounded-sm text-muted-foreground hover:text-foreground ${
                row.hasChildren && !searching ? "" : "invisible"
              }`}
            >
              <ChevronRight className={`size-3.5 transition-transform ${row.expanded ? "rotate-90" : ""}`} />
            </button>
            {row.node && !story && <NodeIcon node={row.node} className="size-3.5 shrink-0" style={{ color }} />}
            {(!row.node || story) && (
              <DesignIcon
                kind={board ? "component" : container.kind}
                route={!row.node && row.design.path === routePagesFile}
                story={story}
                className="size-3.5 shrink-0"
                style={{ color }}
              />
            )}
            {renaming ? (
              <NameInput
                ref={focusOnMount}
                aria-label="Name"
                defaultValue={label}
                onClick={(event) => event.stopPropagation()}
                onFocus={(event) => event.currentTarget.select()}
                onBlur={(event) => handlers.renamed(row, event.currentTarget.value.trim() || undefined)}
                onKeyDown={(event) => {
                  event.stopPropagation()

                  if (event.key !== "Enter" && event.key !== "Escape") {
                    return
                  }

                  // Done with the keys, the keys go back to the tree, on the row renamed.
                  const tree = event.currentTarget.closest<HTMLElement>("[role=tree]")

                  if (event.key === "Enter") {
                    event.currentTarget.blur()
                  } else {
                    handlers.renamed(row, undefined)
                  }

                  requestAnimationFrame(() => tree?.focus())
                }}
                className="h-5 min-w-0 flex-1 rounded-sm border-ring bg-background px-1 py-0 text-sm focus-visible:ring-0 dark:bg-background"
              />
            ) : (
              <Name className="min-w-0 flex-1">{label}</Name>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-1 text-muted-foreground">
              {failure && (
                <Hint label={`${failure.component} fails to draw`} detail="Click to show why in the console">
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`${failure.component} fails to draw. Show why in the console`}
                    className="grid size-4 place-items-center rounded-sm hover:bg-accent"
                    onClick={(event) => {
                      event.stopPropagation()
                      showConsole(session, row.design.key)
                    }}
                  >
                    <OctagonAlert className="size-3 text-destructive" />
                  </button>
                </Hint>
              )}
              {landed !== undefined && (
                <Hint label={landingLabel(landed)}>
                  <span className="flex">
                    <TriangleAlert
                      className="size-3 text-amber-600 dark:text-amber-400"
                      aria-label={landingLabel(landed)}
                    />
                  </span>
                </Hint>
              )}
              {/* A component's slot says which: children, or the prop that takes it. */}
              {row.node?.type === "layout" && row.node.slot !== undefined && container.kind === "component" && (
                <span className="font-mono text-2xs" style={{ color: kindColors.component }}>
                  {row.node.slot}
                </span>
              )}
              {changed && (
                <Hint label={`Changed in ${state.name}`} wait>
                  <span className="flex">
                    <PenLine
                      className="size-3"
                      style={{ color: kindColors.component }}
                      aria-label={`Changed in ${state.name}`}
                    />
                  </span>
                </Hint>
              )}
              {viewports.length > 0 && (
                <Hint label="Changes at some screen sizes" wait>
                  <span className="flex">
                    <MonitorSmartphone className="size-3" aria-label="Changes at some screen sizes" />
                  </span>
                </Hint>
              )}
              {lock && lock.by !== "itself" && hovered && (
                <Hint label={`Locked with ${lock.by === "design" ? container.name : nodeLabel(lock.layer)}`}>
                  <span className="flex opacity-60">
                    <Lock className="size-3" aria-label="Locked" />
                  </span>
                </Hint>
              )}
              {lockable && (lock?.by === "itself" || (!lock && hovered)) && (
                <LockToggle
                  locked={lock?.by === "itself"}
                  onToggle={() => {
                    if (row.node) {
                      const id = row.node.id
                      const label = lock ? "Unlock layer" : "Lock layer"
                      updateContainer(session.doc, row.design.key, label, (current) =>
                        toggleLockedLayers(current, [id])
                      )
                    } else {
                      const label = `${lock ? "Unlock" : "Lock"} ${kindName(container.kind)}`
                      updateContainer(session.doc, row.design.key, label, (current) => setDesignLocked(current, !lock))
                    }
                  }}
                />
              )}
              {hideable && (hidden || hovered) && (
                <VisibilityToggle
                  hidden={hidden}
                  onToggle={() =>
                    updateContainer(session.doc, row.design.key, "Toggle visibility", (current) => {
                      const stateId = activeState(current).id

                      if (!inside) {
                        return toggleHidden(current, stateId, [row.node!.id])
                      }

                      // Only this copy changes, in the state its board shows.
                      const change = { hidden: !hidden }

                      return editInner(current, boardTarget(current, stateId), row.path!, change, library)
                    })
                  }
                />
              )}
              {/* A design with one state says nothing; with more, how many, in words: a story file's are stories. */}
              {row.depth === 0 && container.states && container.states.length > 1 && (
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {container.states.length} {stateNouns(row.design, session.info).many}
                </span>
              )}
            </span>
          </div>
        }
      />
      <ContextMenuContent className="w-52" aria-label={label}>
        <RowMenuItems row={row} onRename={() => handlers.rename(row)} />
      </ContextMenuContent>
    </ContextMenu>
  )
}, sameRow)

/**
 * A layer's eye: it hides the layer in the state its board shows, or shows it again, without selecting it. A hidden
 * layer's eye is crossed out and always shows; a shown one's appears while the layer is hovered, here or on the canvas. The keyboard hides the
 * selection with Ctrl+Shift+H instead, so the eye stays out of the tab order, as the row's arrow does.
 */
function VisibilityToggle({ hidden, onToggle }: { hidden: boolean; onToggle: () => void }) {
  const label = hidden ? "Show" : "Hide"

  return (
    <Hint label={label}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation()
          onToggle()
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        className="grid size-4 place-items-center rounded-sm hover:text-foreground"
      >
        {hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
      </button>
    </Hint>
  )
}

/** A design's own lock, read as `lockSource` reads a layer's. */
function designLock(container: Row["design"]["container"]): LockSource | undefined {
  return container.locked ? { by: "itself" } : undefined
}

/**
 * A layer's or design's lock (PAR-192): locked, it can't be selected or moved on the canvas, only here. Like the eye, a
 * locked one's always shows and an unlocked one's appears while the row is hovered, and it stays out of the tab order:
 * Ctrl+Shift+L locks the selection from the keyboard.
 */
function LockToggle({ locked, onToggle }: { locked: boolean; onToggle: () => void }) {
  const label = locked ? "Unlock" : "Lock"

  return (
    <Hint label={label}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation()
          onToggle()
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        className="grid size-4 place-items-center rounded-sm hover:text-foreground"
      >
        {locked ? <Lock className="size-3" /> : <LockOpen className="size-3" />}
      </button>
    </Hint>
  )
}

type Session = ReturnType<typeof useProject>

function rename(session: Session, row: Row, name: string): void {
  renameAndRecord(session.doc, row.design.key, name, row.node?.id)
}

/** The row as the row menu reads it: its design, and its layer unless it's the design's own row. */
function rowTarget(row: Row): LayersRow {
  return row.path ? { design: row.design.key, node: row.path } : { design: row.design.key }
}

/**
 * A row's menu, for what the right-click selected (see `layersMenu`). Rename renames the row in place, as a
 * double-click does; the rest run the menubar's commands on the selection.
 */
function RowMenuItems({ row, onRename }: { row: Row; onRename: () => void }) {
  const session = useProject()
  const selection = useSelection(session.selection)
  // What the commands can do changes with the designs as well as the selection.
  useContainerEntries(session)

  // A component's board offers what its component's layer does.
  const node = row.node ?? boardOpensTo(row.design)
  const component = node && layerComponent(node, session.info.libraries)
  // A page of the app offers what the router does for it, as Open in browser.
  const page = row.node ? undefined : routePageTarget(session.id, row.design.container)
  const { extensions } = useExtensions(session)

  const placed = { session, extensions, placement: "layers" as const }
  let offers = page ? pageOffers(page.route, placed) : componentOffers(component, placed)

  // Any other layer offers the extensions' commands placed in Layers, run for the layer (PAR-1093).
  if (!page && !component && row.node && row.path === row.node.id) {
    offers = layerOffers(placed, { type: "layer", design: row.design.key, node: row.node.id })
  }

  const items = layersMenu(rowTarget(row), commandsFor(session), selection).map((entry, index) => {
    if (entry.kind === "separator") {
      return <ContextMenuSeparator key={`line-${index}`} />
    }

    if (entry.kind !== "item" || entry.action === "pasteHere") {
      return null
    }

    const { action } = entry
    const icon = iconFor(action)

    return (
      <ContextMenuItem
        key={action}
        disabled={!entry.enabled}
        variant={action === "delete" ? "destructive" : undefined}
        onClick={() =>
          void actions[action].run("layersMenu", action === "rename" ? { session, instead: onRename } : { session })
        }
      >
        {icon}
        {entry.label}
        {entry.keys && <ContextMenuShortcut>{entry.keys}</ContextMenuShortcut>}
      </ContextMenuItem>
    )
  })

  // What the project's extensions offer for a code component, after the editor's own commands.
  return (
    <>
      {items}
      <OfferMenuItems offers={offers} page={page !== undefined} />
      {page && <MarkAsApiItem route={page.route} />}
    </>
  )
}
