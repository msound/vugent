<script lang="ts" module>
  import type { Activity } from './activity';

  /** Activity being shown on a box; a new nonce starts the animation over. */
  export interface Shown extends Activity {
    nonce: number;
  }
</script>

<script lang="ts">
  import {
    Panel,
    SvelteFlow,
    ViewportPortal,
    useSvelteFlow,
    type Node,
    type NodeTypes,
    type Viewport,
  } from '@xyflow/svelte';
  import '@xyflow/svelte/dist/style.css';
  import { untrack } from 'svelte';
  import { targets } from './activity';
  import FileView from './FileView.svelte';
  import FolderView from './FolderView.svelte';
  import LayersPanel from './LayersPanel.svelte';
  import RegionView from './RegionView.svelte';
  import { fetchVersion, type FileNode, type Layout, type Shape } from './api';
  import {
    GAP,
    type Box,
    type FileBox,
    type Region,
    type Scene,
  } from './arrange';
  import { dropTarget, othersIn, type Target } from './drop';
  import { FILE_WIDTH } from './layout';
  import { applyTheme, loadTheme, rememberTheme, type Theme } from './theme';

  let {
    scene,
    shape,
    layout,
    editable = false,
    warning,
    activity,
    polling = false,
    onopenfile,
    onshape,
    ondropbox,
    onlayout,
    onopenbox,
  }: {
    scene: Scene;
    /** The shape the layers are drawn in. */
    shape: Shape;
    /** The team's layout, to change its layers; absent while it can't be read. */
    layout?: Layout;
    /** Whether the layout can be changed; not while `.vugent.yaml` can't be read. */
    editable?: boolean;
    /** Why the layout can't be read or saved, shown over the canvas. */
    warning?: string;
    /** The boxes whose line counts changed in the last live update, by box id, and a number for that update. */
    activity?: { nonce: number; changed: Map<string, Activity> };
    /** The server polls for changes rather than watching files (ADR 0008). */
    polling?: boolean;
    onopenfile: (file: FileNode) => void;
    /** The user picked another shape. */
    onshape: (shape: Shape) => void;
    /**
     * The user dropped the top-level box at `path` into `target`; `shown` lists the other boxes of the target layer
     * as drawn, in order.
     */
    ondropbox: (path: string, target: Target, shown: string[]) => void;
    /** The user changed the layers. */
    onlayout: (next: Layout) => void;
    /** The user opened a collapsed box, with nothing changed in it, to see its files. */
    onopenbox: (path: string) => void;
  } = $props();

  const boxes = $derived(scene.boxes);

  const shapes = [
    ['rings', 'Rings, the first layer innermost'],
    ['top-down', 'Top-down bands, the first layer on top'],
    ['left-right', 'Left-right bands, the first layer on the left'],
  ] as const;

  /** A file's diff opens once the file is drawn this much of the screen's width. */
  const FILL = 0.7;

  /** vugent's version, shown after its name; left out if it cannot be fetched. */
  let version = $state<string>();
  fetchVersion().then(
    (value) => (version = value),
    () => {},
  );

  /**
   * The color theme; index.html has already applied the stored one. Svelte Flow follows `data-theme` on `<html>` by
   * itself, so it needs no forceColorMode.
   */
  let theme = $state<Theme>(loadTheme());

  const themes = [
    ['light', 'Light'],
    ['auto', 'Auto, following the system'],
    ['dark', 'Dark'],
  ] as const;

  function switchTheme(value: Theme) {
    theme = value;
    applyTheme(value);
    rememberTheme(value);
  }

  const nodeTypes: NodeTypes = {
    region: RegionView,
    folder: FolderView,
    file: FileView,
  };
  const flow = useSvelteFlow();

  // Leave room on the left for the sidebar (--sidebar-width plus its margin and a gap) and at the top for the header
  // (--header-height plus its margin and a gap).
  const fitPadding = {
    top: '84px',
    right: '4%',
    bottom: '4%',
    left: '320px',
  } as const;
  let viewport = $state<Viewport>({ x: 0, y: 0, zoom: 1 });

  let width = $state(0);
  let height = $state(0);

  // Svelte Flow fits the view itself (the fitView prop). Calling flow.fitView() here instead loops forever inside
  // Svelte Flow for some trees, such as one with only files at the root, and the page freezes.
  function oninit() {
    viewport = flow.getViewport();
  }

  // Every zoom at which a box appears or a folder opens, in ascending order.
  const thresholds = $derived(
    [
      ...new Set(
        boxes.flatMap((box) =>
          box.kind === 'folder'
            ? [box.revealZoom, box.openZoom]
            : [box.revealZoom],
        ),
      ),
    ].sort((a, b) => a - b),
  );

  // The largest threshold the zoom has reached. Nodes only change when it does, not on every frame.
  const reached = $derived.by(() => {
    let low = 0;
    let high = thresholds.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (thresholds[mid] <= viewport.zoom) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low === 0 ? -Infinity : thresholds[low - 1];
  });

  /** How long activity stays on a box, in milliseconds; longer than its animations. */
  const ACTIVITY_DURATION = 1500;

  /** The boxes animating now, by box id. */
  let shown = $state(new Map<string, Shown>());

  // Each live update animates the boxes on screen as they are then. The animation is left alone afterwards, so a box
  // that scrolls into view or opens later does not animate again.
  $effect(() => {
    if (!activity) {
      return;
    }
    const { nonce, changed } = activity;
    shown = untrack(() => {
      const screen = { ...viewport, width, height };
      const found = targets(changed, boxes, reached, screen);
      return new Map(
        [...found].map(([id, change]) => [id, { ...change, nonce }]),
      );
    });
    const timer = setTimeout(() => (shown = new Map()), ACTIVITY_DURATION);
    return () => clearTimeout(timer);
  });

  /** The box being dragged, and where it would drop. */
  let dragging = $state<string | undefined>();
  let dropping = $state<Target | undefined>();

  /** Where a layer's node goes and how large it is. */
  function bounds(region: Region) {
    return region.kind === 'ring'
      ? {
          x: region.cx - region.outer,
          y: region.cy - region.outer,
          width: 2 * region.outer,
          height: 2 * region.outer,
        }
      : {
          x: region.x,
          y: region.y,
          width: region.width,
          height: region.height,
        };
  }

  /** The layers, drawn under the boxes and never in the way of the pointer. */
  const regionNodes = $derived<Node[]>(
    scene.regions.map((region) => {
      const { x, y, width, height } = bounds(region);
      return {
        id: `region:${region.id}`,
        type: 'region',
        position: { x, y },
        width,
        height,
        data: { region, target: dropping?.place === region.place },
        class: 'region-node',
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
      };
    }),
  );

  const boxNodes = $derived<Node[]>(
    boxes.map((box) => ({
      id: box.id,
      type: box.kind,
      position: { x: box.x, y: box.y },
      parentId: box.parentId,
      width: box.width,
      height: box.height,
      data: {
        box,
        open: box.kind === 'folder' && box.openZoom <= reached,
        activity: shown.get(box.id),
      },
      hidden: box.revealZoom > reached,
      // Only top-level boxes move, between layers; what is inside them goes with them (ADR 0011).
      draggable: editable && box.kind === 'folder',
      selectable: false,
      connectable: false,
    })),
  );

  /** Counts the drags that ended, so that the nodes are made again even when a drop changes nothing. */
  let drops = $state(0);

  // Svelte Flow moves a dragged node itself. Making the nodes again at the end of every drag puts each box back where
  // the scene says, so a drop that changes nothing snaps the box back.
  const nodes = $derived.by(() => {
    void drops;
    // Svelte Flow keeps the position it dragged a node to until it is given a new node object.
    return [
      ...regionNodes,
      ...boxNodes.map((node) => (node.type === 'folder' ? { ...node } : node)),
    ];
  });

  function pointer(event: MouseEvent | TouchEvent) {
    const point = 'touches' in event ? event.changedTouches[0] : event;
    return flow.screenToFlowPosition({ x: point.clientX, y: point.clientY });
  }

  function ondragstart({ targetNode }: { targetNode: Node | null }) {
    const box = targetNode?.data.box as Box | undefined;
    dragging = box?.kind === 'folder' ? box.path : undefined;
  }

  function ondrag({ event }: { event: MouseEvent | TouchEvent }) {
    if (dragging !== undefined) {
      dropping = dropTarget(scene, dragging, pointer(event));
    }
  }

  function ondragstop({ event }: { event: MouseEvent | TouchEvent }) {
    const path = dragging;
    const target =
      path === undefined ? undefined : dropTarget(scene, path, pointer(event));
    dragging = undefined;
    dropping = undefined;
    // After Svelte Flow has finished with the drag, which it does after this handler.
    requestAnimationFrame(() => (drops += 1));
    if (path === undefined || target === undefined) {
      return;
    }
    const shown = othersIn(scene, target.place, path).map((box) => box.path);
    ondropbox(path, target, shown);
  }

  /** Everything on the canvas, to fit the view to when the shape changes. */
  function sceneBounds() {
    const all = scene.regions.map(bounds);
    const left = Math.min(...all.map((b) => b.x));
    const top = Math.min(...all.map((b) => b.y));
    const right = Math.max(...all.map((b) => b.x + b.width));
    const bottom = Math.max(...all.map((b) => b.y + b.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  // A new shape moves everything, so the view is fitted to it again. Other changes to the layout leave the view.
  let fittedShape = untrack(() => shape);
  $effect(() => {
    if (shape === fittedShape) {
      return;
    }
    fittedShape = shape;
    // Fitted once Svelte Flow has the new nodes.
    requestAnimationFrame(
      () => void flow.fitBounds(sceneBounds(), { padding: fitPadding }),
    );
  });

  const files = $derived(
    boxes.filter((box): box is FileBox => box.kind === 'file'),
  );

  // The file whose diff was last opened by zooming in. It does not open again until the user zooms away from it,
  // so that closing the diff returns to the canvas, unchanged.
  let opened: string | undefined;

  function onmove(_: unknown, moved: Viewport) {
    const zoomedIn = moved.zoom > viewport.zoom;
    viewport = moved;
    const file = fillingFile(moved);
    if (!file) {
      opened = undefined;
    } else if (zoomedIn && file.id !== opened) {
      // Only zooming in opens a diff; panning across files that fill the screen does not.
      opened = file.id;
      onopenfile(file.file);
    }
  }

  /** The file at the center of the screen, if it is zoomed in far enough to fill most of the screen. */
  function fillingFile({ x, y, zoom }: Viewport): FileBox | undefined {
    if (width === 0 || FILE_WIDTH * zoom < FILL * width) {
      return undefined;
    }
    const centerX = (width / 2 - x) / zoom;
    const centerY = (height / 2 - y) / zoom;
    return files.find(
      (file) =>
        file.revealZoom <= zoom &&
        centerX >= file.absX &&
        centerX <= file.absX + file.width &&
        centerY >= file.absY &&
        centerY <= file.absY + file.height,
    );
  }

  function onnodeclick({
    node,
    event,
  }: {
    node: Node;
    event: MouseEvent | TouchEvent;
  }) {
    // Svelte Flow has no double-click event for nodes, but a click's detail counts the clicks in a row.
    if (event.detail !== 2) {
      return;
    }
    const box = node.data.box as Box;
    if (box.kind === 'file') {
      onopenfile(box.file);
    } else {
      if (box.collapsed) {
        onopenbox(box.path);
      }
      void flow.fitBounds(
        { x: box.absX, y: box.absY, width: box.width, height: box.height },
        { duration: 400, padding: fitPadding },
      );
    }
  }
</script>

<div class="canvas" bind:clientWidth={width} bind:clientHeight={height}>
  <SvelteFlow
    {nodes}
    edges={[]}
    {nodeTypes}
    {oninit}
    fitView
    fitViewOptions={{ padding: fitPadding }}
    {onmove}
    {onnodeclick}
    onnodedragstart={ondragstart}
    onnodedrag={ondrag}
    onnodedragstop={ondragstop}
    minZoom={0.0005}
    maxZoom={12}
    zoomOnDoubleClick={false}
    nodesDraggable={editable}
    nodesConnectable={false}
    elementsSelectable={false}
    onlyRenderVisibleElements
  >
    {#if dropping?.marker}
      {@const marker = dropping.marker}
      <ViewportPortal target="front">
        <div
          class="slot"
          style:left="{marker.x}px"
          style:top="{marker.y}px"
          style:height="{marker.length}px"
          style:width="{Math.max(GAP / 4, 4 / viewport.zoom)}px"
          style:transform="translate(-50%, -50%) rotate({marker.angle}deg)"
        ></div>
      </ViewportPortal>
    {/if}
    <Panel position="bottom-left">
      <div class="title">
        <h1>
          <a
            href="https://github.com/msound/vugent"
            target="_blank"
            rel="noopener noreferrer"
            title="vugent on GitHub"
          >
            <img src="/logo.svg" alt="" />vugent
            {#if version}<span class="version">{version}</span>{/if}
          </a>
        </h1>
        <div class="themes" role="group" aria-label="Color theme">
          {#each themes as [value, name] (value)}
            <button
              type="button"
              aria-pressed={theme === value}
              aria-label={name}
              title={name}
              onclick={() => switchTheme(value)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {#if value === 'light'}
                  <circle cx="12" cy="12" r="4" />
                  <path
                    d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
                  />
                {:else if value === 'auto'}
                  <circle cx="12" cy="12" r="8" />
                  <path d="M12 4a8 8 0 0 1 0 16Z" class="filled" />
                {:else}
                  <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
                {/if}
              </svg>
            </button>
          {/each}
        </div>
      </div>
      {#if polling}
        <p
          class="polling"
          title="vugent cannot watch this folder for changes, so it checks every few seconds; its terminal says why."
        >
          Checking for changes every few seconds
        </p>
      {/if}
    </Panel>
    <Panel position="bottom-right">
      {#if warning}
        <p class="warning" role="alert">{warning}</p>
      {/if}
      <div class="controls">
        {#if layout}
          <LayersPanel {layout} {editable} onchange={onlayout} />
        {/if}
        <div class="shapes" role="group" aria-label="Shape of the layers">
          {#each shapes as [value, name] (value)}
            <button
              type="button"
              aria-pressed={shape === value}
              aria-label={name}
              title={name}
              disabled={!editable}
              onclick={() => onshape(value)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {#if value === 'rings'}
                  <circle cx="12" cy="12" r="3" />
                  <circle cx="12" cy="12" r="6.5" />
                  <circle cx="12" cy="12" r="10" />
                {:else if value === 'top-down'}
                  <rect x="3" y="3" width="18" height="5" rx="1" />
                  <rect x="3" y="10" width="18" height="5" rx="1" />
                  <rect x="3" y="17" width="18" height="4" rx="1" />
                {:else}
                  <rect x="3" y="3" width="5" height="18" rx="1" />
                  <rect x="10" y="3" width="5" height="18" rx="1" />
                  <rect x="17" y="3" width="4" height="18" rx="1" />
                {/if}
              </svg>
            </button>
          {/each}
        </div>
      </div>
    </Panel>
  </SvelteFlow>
</div>

<style>
  .canvas {
    position: fixed;
    inset: 0;
  }

  .canvas :global(.svelte-flow) {
    --xy-background-color: var(--canvas);
  }

  /* The title and the theme toggle sit side by side, looking alike. */
  .title {
    display: flex;
    align-items: stretch;
    gap: 0.4rem;
  }

  h1 {
    display: flex;
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
  }

  /* The whole title links to vugent's GitHub page, looking the same as before. */
  h1 a {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.2rem 0.6rem;
    color: var(--text);
    text-decoration: none;
    background: var(--bg);
    border: 1px solid var(--unchanged-border);
    border-radius: 6px;
  }

  h1 a:hover {
    border-color: var(--text-muted);
  }

  h1 a:focus-visible {
    outline: 2px solid var(--selected-border);
    outline-offset: 2px;
  }

  /* Where a dragged box would drop. */
  .slot {
    position: absolute;
    border-radius: 999px;
    background: var(--selected-border);
    pointer-events: none;
  }

  /* Layers never take the pointer, so that dragging on them pans the canvas. */
  .canvas :global(.svelte-flow__node.region-node) {
    pointer-events: none;
  }

  .themes,
  .shapes {
    display: flex;
    padding: 2px;
    gap: 2px;
    background: var(--bg);
    border: 1px solid var(--unchanged-border);
    border-radius: 6px;
  }

  .controls {
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    gap: 0.4rem;
  }

  .shapes {
    width: fit-content;
  }

  .warning {
    max-width: 28rem;
    margin: 0 0 0.4rem;
    padding: 0.4rem 0.7rem;
    font-size: 0.85rem;
    color: var(--text);
    white-space: pre-wrap;
    background: var(--deleted-bg);
    border: 1px solid var(--deleted-border);
    border-radius: 6px;
  }

  .themes button,
  .shapes button {
    display: grid;
    place-items: center;
    padding: 0 0.35rem;
    color: var(--text-muted);
    background: none;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }

  .shapes button:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .themes button:hover,
  .shapes button:enabled:hover {
    color: var(--text);
  }

  .themes button[aria-pressed='true'],
  .shapes button[aria-pressed='true'] {
    color: var(--text);
    background: var(--selected-bg);
  }

  .themes button:focus-visible,
  .shapes button:focus-visible {
    outline: 2px solid var(--selected-border);
  }

  .themes svg,
  .shapes svg {
    width: 1rem;
    height: 1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .themes svg .filled {
    fill: currentColor;
  }

  .version {
    font-size: 0.75rem;
    font-weight: 400;
    color: var(--text-muted);
  }

  .polling {
    width: fit-content;
    margin: 0.3rem 0 0;
    padding: 0.1rem 0.6rem;
    font-size: 0.75rem;
    color: var(--text-muted);
    background: var(--bg);
    border: 1px solid var(--unchanged-border);
    border-radius: 6px;
  }

  h1 img {
    width: 1.1em;
    height: 1.1em;
  }
</style>
