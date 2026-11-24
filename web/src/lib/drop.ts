// Dropping a top-level box into a slot of a layer, or into Unsorted (ADR 0012). Positions snap to slots: before,
// between or after the boxes of a layer. Only a change of layer or order changes the layout.

import type { Layout, Shape } from './api';
import {
  GAP,
  type FolderBox,
  type Place,
  type Region,
  type Scene,
} from './arrange';

/** A line drawn where a dragged box would go, centered on `x`, `y` and turned `angle` degrees from vertical. */
export interface Marker {
  x: number;
  y: number;
  angle: number;
  length: number;
}

/** Where a dragged box would go: a layer and the index among its other boxes, or Unsorted. */
export interface Target {
  place: Place;
  index: number;
  /** Where to draw the slot; absent when the layer has no other boxes, or for Unsorted. */
  marker?: Marker;
}

/** The layer or Unsorted at `point`, if any. */
export function regionAt(
  scene: Scene,
  point: { x: number; y: number },
): Region | undefined {
  return scene.regions.find((region) => {
    if (region.kind === 'ring') {
      const distance = Math.hypot(point.x - region.cx, point.y - region.cy);
      return distance >= region.inner && distance < region.outer;
    }
    return (
      point.x >= region.x &&
      point.x < region.x + region.width &&
      point.y >= region.y &&
      point.y < region.y + region.height
    );
  });
}

/** The slot the box at `path` would drop into with the pointer at `point`, or none outside every layer. */
export function dropTarget(
  scene: Scene,
  path: string,
  point: { x: number; y: number },
): Target | undefined {
  const region = regionAt(scene, point);
  if (!region) {
    return undefined;
  }
  if (region.place === 'unsorted') {
    return { place: 'unsorted', index: 0 };
  }
  const others = othersIn(scene, region.place, path);
  let best: Target = { place: region.place, index: 0 };
  let nearest = Infinity;
  others.forEach((box, index) => {
    for (const [marker, slot] of [
      [edge(box, region, scene.shape, -1), index],
      [edge(box, region, scene.shape, 1), index + 1],
    ] as const) {
      const distance = Math.hypot(marker.x - point.x, marker.y - point.y);
      if (distance < nearest) {
        nearest = distance;
        best = { place: region.place, index: slot, marker };
      }
    }
  });
  return best;
}

/**
 * The listed top-level boxes in `place` other than the one at `path`, in order. Guessed boxes always follow the listed
 * ones, so they have no slots of their own.
 */
export function othersIn(
  scene: Scene,
  place: Place,
  path: string,
): FolderBox[] {
  return scene.boxes
    .filter(
      (box): box is FolderBox =>
        box.kind === 'folder' &&
        box.place === place &&
        box.path !== path &&
        !box.guessed,
    )
    .sort((a, b) => a.slot - b.slot);
}

/** The slot just before (`side` -1) or after (`side` 1) `box`, along the way boxes go in `region`. */
function edge(
  box: FolderBox,
  region: Region,
  shape: Shape,
  side: -1 | 1,
): Marker {
  const cx = box.absX + box.width / 2;
  const cy = box.absY + box.height / 2;
  if (region.kind === 'ring') {
    const angle = Math.atan2(cy - region.cy, cx - region.cx);
    // Clockwise along the ring, as screen y grows downwards.
    const [tx, ty] = [-Math.sin(angle), Math.cos(angle)];
    const reach = Math.hypot(box.width, box.height) / 2 + GAP / 2;
    return {
      x: cx + side * tx * reach,
      y: cy + side * ty * reach,
      angle: (angle * 180) / Math.PI + 90,
      length: Math.min(box.width, box.height),
    };
  }
  // Boxes go left to right, except in left-right bands, where they go top to bottom.
  if (shape !== 'left-right') {
    return {
      x: side < 0 ? box.absX - GAP / 2 : box.absX + box.width + GAP / 2,
      y: cy,
      angle: 0,
      length: box.height,
    };
  }
  return {
    x: cx,
    y: side < 0 ? box.absY - GAP / 2 : box.absY + box.height + GAP / 2,
    angle: 90,
    length: box.width,
  };
}

/**
 * The layout with the box at `path` moved to `target`, or undefined when that leaves the layout as it was. `shown`
 * lists the other boxes of the target layer as drawn, in order, since the layout may also list boxes that aren't
 * drawn, such as ones that are gone.
 */
export function moveBox(
  layout: Layout,
  path: string,
  target: Target,
  shown: string[],
): Layout | undefined {
  const layers = layout.layers.map((layer) => ({
    ...layer,
    boxes: layer.boxes.filter((box) => box !== path),
  }));
  if (target.place !== 'unsorted') {
    const boxes = layers[target.place].boxes;
    const before = shown[target.index];
    const after = shown[target.index - 1];
    const at =
      before !== undefined && boxes.includes(before)
        ? boxes.indexOf(before)
        : after !== undefined && boxes.includes(after)
          ? boxes.indexOf(after) + 1
          : boxes.length;
    boxes.splice(at, 0, path);
  }
  const next = { ...layout, layers };
  return JSON.stringify(next.layers) === JSON.stringify(layout.layers)
    ? undefined
    : next;
}
