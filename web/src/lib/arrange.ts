// Places the measured top-level boxes on the canvas in the team's layers (ADR 0011, ADR 0012). Nothing here is saved:
// a box's place follows from its layer, its place in the layer's list and the sizes of the boxes before it, so the
// same layout and the same boxes always give the same canvas.
//
// Rings are circles around the canvas's origin, the first layer innermost. Boxes go clockwise from twelve o'clock
// along tracks: circles inside the ring, each as wide as its widest box. A track takes boxes until the next one would
// not fit around it, and the rest go on the next track out. The first layer's first box sits in the middle when the
// layer has a single box or starts with one that is alone on its track.
//
// Bands are rectangles side by side. In top-down bands boxes go left to right and wrap into another row once the row
// is full; in left-right bands they go top to bottom and wrap into another column. All bands are as wide (or as tall)
// as the widest box, or as a square of all their boxes, whichever is more.
//
// Unsorted holds every box that isn't listed in a layer, ordered by path, in rows. It sits to the right of the
// layers, or below left-right bands.

import type { FileNode, FolderNode, Layout, Role, Shape } from './api';
import { guessRole } from './guess';
import {
  comparePaths,
  FILE_HEIGHT,
  FILE_WIDTH,
  OPEN_PIXELS,
  type Package,
} from './layout';

/** Space between boxes. */
export const GAP = FILE_HEIGHT;

/** Where a top-level box is: in a layer, by its index, or in Unsorted. */
export type Place = number | 'unsorted';

interface BoxBase {
  /** Unique among boxes: `d:` or `f:` followed by the path. */
  id: string;
  name: string;
  path: string;
  /** The id of the box this box is drawn in, if any. */
  parentId?: string;
  /** Position relative to the parent box, or on the canvas for a top-level box. */
  x: number;
  y: number;
  /** Position on the canvas. */
  absX: number;
  absY: number;
  width: number;
  height: number;
  /** The smallest zoom at which the box is shown. */
  revealZoom: number;
}

/** A top-level box: a folder standing in for a package, with the files directly in it. */
export interface FolderBox extends BoxBase {
  kind: 'folder';
  folder: FolderNode;
  /** Height of the band at the top that holds the box's name. */
  header: number;
  /** The smallest zoom at which the box shows its files. */
  openZoom: number;
  /** The layer it is in, or Unsorted. */
  place: Place;
  /** Its index in its layer's list of boxes, or in Unsorted. */
  slot: number;
  /** Its layer is a guess from its name, which isn't saved until the box is dropped somewhere. */
  guessed: boolean;
  /** Nothing changed in it, so its files aren't drawn until the user opens it (#46). */
  collapsed: boolean;
  /** How many files it holds. */
  files: number;
}

export interface FileBox extends BoxBase {
  kind: 'file';
  file: FileNode;
}

export type Box = FolderBox | FileBox;

/** A layer, drawn as a ring or a band, or the Unsorted area. */
export type Region =
  | {
      kind: 'ring';
      id: string;
      name: string;
      place: number;
      role?: Role;
      /** The ring's center on the canvas. */
      cx: number;
      cy: number;
      inner: number;
      outer: number;
      /** Height of the band at the outer edge that holds the layer's name. */
      label: number;
      /** The circles boxes are placed on, from the inside out; empty when the layer has no boxes. */
      tracks: Track[];
    }
  | {
      kind: 'band';
      id: string;
      name: string;
      place: Place;
      role?: Role;
      x: number;
      y: number;
      width: number;
      height: number;
      /** Height of the band at the top that holds the layer's name. */
      label: number;
    };

/** A circle in a ring, holding boxes around it. */
export interface Track {
  radius: number;
  /** The angle of each box's center, in radians, clockwise from three o'clock. */
  angles: number[];
}

/** What the canvas draws. */
export interface Scene {
  /** How the layers are drawn. */
  shape: Shape;
  /** Top-level boxes first, then the files in them, each after its box. */
  boxes: Box[];
  regions: Region[];
}

/** What a layer gets in a scene. */
interface Group {
  place: Place;
  name: string;
  role?: Role;
  /** The listed boxes in order, then the guessed ones by path. */
  packages: Package[];
  /** The paths of the boxes that are only guessed to be here. */
  guessed: string[];
}

/**
 * Splits `packages` among the layers of `layout`, keeping each listed box in the first place it is listed. A box
 * that isn't listed goes to the first layer with the role its folder's name suggests, after the listed boxes, or
 * else to Unsorted.
 */
export function groups(
  packages: Package[],
  layout: Layout | undefined,
): Group[] {
  const byPath = new Map(packages.map((pack) => [pack.path, pack]));
  const placed = new Set<string>();
  const layers: Group[] = (layout?.layers ?? []).map((layer, index) => ({
    place: index,
    name: layer.name,
    role: layer.role,
    packages: layer.boxes.flatMap((path) => {
      const pack = byPath.get(path);
      if (!pack || placed.has(path)) {
        return [];
      }
      placed.add(path);
      return [pack];
    }),
    guessed: [],
  }));
  const unsorted: Group = {
    place: 'unsorted',
    name: 'Unsorted',
    packages: [],
    guessed: [],
  };
  const rest = packages
    .filter((pack) => !placed.has(pack.path))
    .sort((a, b) => comparePaths(a.path, b.path));
  for (const pack of rest) {
    const role = guessRole(pack.path);
    const layer = role && layers.find((group) => group.role === role);
    if (layer) {
      layer.packages.push(pack);
      layer.guessed.push(pack.path);
    } else {
      unsorted.packages.push(pack);
    }
  }
  return [...layers, unsorted];
}

/**
 * Lays out `packages` in the layers of `layout`, or all in Unsorted when there is no layout. A collapsed box shows its
 * files only once its path is in `opened`.
 */
export function arrange(
  packages: Package[],
  layout: Layout | undefined,
  opened: ReadonlySet<string> = new Set(),
): Scene {
  const all = groups(
    packages.map((pack) =>
      pack.collapsed && opened.has(pack.path)
        ? { ...pack, collapsed: false }
        : pack,
    ),
    layout,
  );
  const layers = all.slice(0, -1);
  const unsorted = all[all.length - 1];
  const shape: Shape = layout?.shape ?? 'rings';

  const scene: Scene = { shape, boxes: [], regions: [] };
  const guessed = new Set(all.flatMap((group) => group.guessed));
  let right: number;
  let bottom: number;
  let top: number;
  let left: number;
  if (shape === 'rings') {
    const extent = rings(layers, scene);
    [left, top, right, bottom] = [-extent, -extent, extent, extent];
  } else {
    [left, top, right, bottom] = bands(layers, shape, scene);
  }

  const hasLayers = scene.regions.length > 0;
  const space = hasLayers ? labelSize(Math.max(right - left, bottom - top)) : 0;
  const below = shape === 'left-right';
  const origin = !hasLayers
    ? { x: 0, y: 0 }
    : below
      ? { x: left, y: bottom + space }
      : { x: right + space, y: top };
  const width = below && hasLayers ? right - left : undefined;
  area(unsorted, origin, width, scene);
  for (const box of scene.boxes) {
    if (box.kind === 'folder' && guessed.has(box.path)) {
      box.guessed = true;
    }
  }
  return scene;
}

/** The height of a layer's name band, for a layer `size` across. */
function labelSize(size: number): number {
  return Math.max(2 * FILE_HEIGHT, size * 0.03);
}

/** The diameter of the circle around a box: how much room it needs on a ring, whatever angle it sits at. */
function diameter(pack: Package): number {
  return Math.hypot(pack.width, pack.height);
}

/** Adds the rings of `layers` to `scene` and returns the outer radius of the last one. */
function rings(layers: Group[], scene: Scene): number {
  let radius = 0;
  for (const layer of layers) {
    const inner = radius;
    const tracks: Track[] = [];
    let at = inner + (inner === 0 ? 0 : GAP);
    let rest = layer.packages;
    while (rest.length > 0) {
      const { count, thickness, radius: trackRadius } = fill(rest, at);
      const taken = rest.slice(0, count);
      const track = { radius: trackRadius, angles: spread(taken, trackRadius) };
      tracks.push(track);
      taken.forEach((pack, index) => {
        const angle = track.angles[index];
        const slot = layer.packages.length - rest.length + index;
        place(
          pack,
          trackRadius * Math.cos(angle) - pack.width / 2,
          trackRadius * Math.sin(angle) - pack.height / 2,
          layer.place,
          slot,
          scene,
        );
      });
      at = trackRadius + thickness / 2 + GAP;
      rest = rest.slice(count);
    }
    // An empty layer keeps some thickness, so that it can be seen and boxes can be dropped into it.
    const content = Math.max(at, inner + GAP + 2 * FILE_HEIGHT);
    const label = labelSize(2 * content);
    const outer = content + label;
    scene.regions.push({
      kind: 'ring',
      id: `layer:${layer.place}`,
      name: layer.name,
      place: layer.place as number,
      role: layer.role,
      cx: 0,
      cy: 0,
      inner,
      outer,
      label,
      tracks,
    });
    radius = outer;
  }
  return radius;
}

/**
 * How many of `packages` fit around one track whose inside is at `at`, how thick the track is and the radius its
 * boxes' centers are on. The first box always fits; at the very middle, only one box fits.
 */
export function fill(
  packages: Package[],
  at: number,
): { count: number; thickness: number; radius: number } {
  let count = 1;
  let thickness = diameter(packages[0]);
  if (at > 0) {
    while (count < packages.length) {
      const wider = Math.max(thickness, diameter(packages[count]));
      if (!fits(packages.slice(0, count + 1), at + wider / 2)) {
        break;
      }
      count += 1;
      thickness = wider;
    }
  }
  return { count, thickness, radius: at === 0 ? 0 : at + thickness / 2 };
}

/** The angle between the centers of two neighbouring boxes on a circle of `radius`, so that they don't touch. */
function step(a: Package, b: Package, radius: number): number {
  const chord = (diameter(a) + diameter(b)) / 2 + GAP;
  return chord >= 2 * radius ? Infinity : 2 * Math.asin(chord / (2 * radius));
}

/** Whether `packages` fit around a circle of `radius`, the last one next to the first. */
function fits(packages: Package[], radius: number): boolean {
  let total = 0;
  for (let index = 0; index < packages.length; index++) {
    total += step(
      packages[index],
      packages[(index + 1) % packages.length],
      radius,
    );
  }
  return total <= 2 * Math.PI;
}

/**
 * The angles of `packages` around a circle of `radius`, clockwise from twelve o'clock, with the space left over
 * shared evenly between them.
 */
function spread(packages: Package[], radius: number): number[] {
  const start = -Math.PI / 2;
  if (packages.length === 1 || radius === 0) {
    return packages.map(() => start);
  }
  const steps = packages.map((pack, index) =>
    step(pack, packages[(index + 1) % packages.length], radius),
  );
  const extra =
    (2 * Math.PI - steps.reduce((sum, value) => sum + value, 0)) /
    packages.length;
  const angles: number[] = [];
  let angle = start;
  for (const value of steps) {
    angles.push(angle);
    angle += value + extra;
  }
  return angles;
}

/** Adds the bands of `layers` to `scene` and returns their bounds: left, top, right, bottom. */
function bands(
  layers: Group[],
  shape: Exclude<Shape, 'rings'>,
  scene: Scene,
): [number, number, number, number] {
  if (layers.length === 0) {
    return [0, 0, 0, 0];
  }
  const across = shape === 'top-down';
  const all = layers.flatMap((layer) => layer.packages);
  // How far a band reaches along its boxes: as wide as the widest box, or as a square of all the boxes.
  const widest = Math.max(
    6 * FILE_WIDTH,
    ...all.map((pack) => (across ? pack.width : pack.height)),
  );
  const square = Math.sqrt(
    all.reduce(
      (sum, pack) => sum + (pack.width + GAP) * (pack.height + GAP),
      0,
    ) * (across ? 1.6 : 1 / 1.6),
  );
  const length = Math.max(widest, steps(square));
  const label = labelSize(length);

  let offset = 0;
  for (const layer of layers) {
    // Laid out as if top-down, then turned for left-right bands, whose name stays at the top.
    const flowed = flow(
      layer.packages.map((pack) =>
        across
          ? { width: pack.width, height: pack.height }
          : { width: pack.height, height: pack.width },
      ),
      length,
    );
    const depth = Math.max(flowed.depth, 2 * FILE_HEIGHT) + 2 * GAP;
    layer.packages.forEach((pack, slot) => {
      const { along, across: deep } = flowed.places[slot];
      const x = across ? GAP + along : offset + GAP + deep;
      const y = across ? offset + label + deep : label + along;
      place(pack, x, y, layer.place, slot, scene);
    });
    const region = across
      ? {
          x: 0,
          y: offset,
          width: length + 2 * GAP,
          height: label + depth - GAP,
        }
      : { x: offset, y: 0, width: depth, height: label + length + GAP };
    scene.regions.push({
      kind: 'band',
      id: `layer:${layer.place}`,
      name: layer.name,
      place: layer.place,
      role: layer.role,
      ...region,
      label,
    });
    offset += (across ? region.height : region.width) + GAP;
  }
  const end = offset - GAP;
  return across
    ? [0, 0, length + 2 * GAP, end]
    : [0, 0, end, label + length + GAP];
}

/**
 * Rounds a band's length up to the next of a few fixed lengths, so that a box that grows a little doesn't change
 * the length and wrap the boxes before it into other rows.
 */
function steps(length: number): number {
  let step = 6 * FILE_WIDTH;
  while (step < length) {
    step *= 1.25;
  }
  return step;
}

/**
 * Places boxes in rows of at most `length`, left to right, starting a row when the next box doesn't fit. Returns
 * each box's place along and across the rows, and how deep the rows are together.
 */
export function flow(
  sizes: { width: number; height: number }[],
  length: number,
): { places: { along: number; across: number }[]; depth: number } {
  const places: { along: number; across: number }[] = [];
  let along = 0;
  let across = 0;
  let row = 0;
  for (const size of sizes) {
    if (along > 0 && along + size.width > length) {
      across += row + GAP;
      along = 0;
      row = 0;
    }
    places.push({ along, across });
    along += size.width + GAP;
    row = Math.max(row, size.height);
  }
  return { places, depth: across + row };
}

/** Adds Unsorted at `origin`, in rows as long as `width`, or as a square of its boxes. */
function area(
  group: Group,
  origin: { x: number; y: number },
  width: number | undefined,
  scene: Scene,
) {
  const packages = group.packages;
  const widest = Math.max(
    6 * FILE_WIDTH,
    ...packages.map((pack) => pack.width),
  );
  const square = Math.sqrt(
    packages.reduce(
      (sum, pack) => sum + (pack.width + GAP) * (pack.height + GAP),
      0,
    ) * 1.6,
  );
  const length = Math.max(
    widest,
    width === undefined ? square : width - 2 * GAP,
  );
  const label = labelSize(length);
  const flowed = flow(packages, length);
  packages.forEach((pack, slot) => {
    const { along, across } = flowed.places[slot];
    place(
      pack,
      origin.x + GAP + along,
      origin.y + label + across,
      'unsorted',
      slot,
      scene,
    );
  });
  scene.regions.push({
    kind: 'band',
    id: 'unsorted',
    name: group.name,
    place: 'unsorted',
    x: origin.x,
    y: origin.y,
    width: length + 2 * GAP,
    height: label + Math.max(flowed.depth, 2 * FILE_HEIGHT) + GAP,
    label,
  });
}

/** Adds a top-level box at `x`, `y` on the canvas, and the files inside it. */
function place(
  pack: Package,
  x: number,
  y: number,
  where: Place,
  slot: number,
  scene: Scene,
) {
  const id = `d:${pack.path}`;
  // A collapsed box never opens by zooming in.
  const openZoom = pack.collapsed
    ? Infinity
    : OPEN_PIXELS / Math.min(pack.width, pack.height);
  scene.boxes.push({
    kind: 'folder',
    id,
    name: pack.path,
    path: pack.path,
    folder: pack.folder,
    x,
    y,
    absX: x,
    absY: y,
    width: pack.width,
    height: pack.height,
    header: pack.header,
    revealZoom: 0,
    openZoom,
    place: where,
    slot,
    guessed: false,
    collapsed: pack.collapsed,
    files: pack.files.length,
  });
  if (pack.collapsed) {
    return;
  }
  for (const { file, x: fileX, y: fileY } of pack.files) {
    scene.boxes.push({
      kind: 'file',
      id: `f:${file.path}`,
      name: file.name,
      path: file.path,
      file,
      parentId: id,
      x: fileX,
      y: fileY,
      absX: x + fileX,
      absY: y + fileY,
      width: FILE_WIDTH,
      height: FILE_HEIGHT,
      revealZoom: openZoom,
    });
  }
}
