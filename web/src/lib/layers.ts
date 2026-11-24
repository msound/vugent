// Changes to the team's layers (ADR 0011): adding, renaming, reordering and removing them. A layer keeps its role
// when renamed or moved, added layers have none, and a removed layer's boxes go to Unsorted.

import type { Layout } from './api';

/** The name of a layer when it is added; the user renames it. */
export const NEW_LAYER = 'New layer';

/** Adds a layer with no role and no boxes after the others: the outermost ring, the bottom or the right band. */
export function addLayer(layout: Layout, name = NEW_LAYER): Layout {
  return {
    ...layout,
    layers: [...layout.layers, { name, boxes: [] }],
  };
}

/** Renames the layer at `index`; a name that is empty, or that hasn't changed, changes nothing. */
export function renameLayer(
  layout: Layout,
  index: number,
  name: string,
): Layout | undefined {
  const trimmed = name.trim();
  if (trimmed === '' || layout.layers[index]?.name === trimmed) {
    return undefined;
  }
  return {
    ...layout,
    layers: layout.layers.map((layer, at) =>
      at === index ? { ...layer, name: trimmed } : layer,
    ),
  };
}

/** Moves the layer at `index` by `by` places, inwards or up for -1; one moved past either end changes nothing. */
export function moveLayer(
  layout: Layout,
  index: number,
  by: number,
): Layout | undefined {
  const to = index + by;
  if (by === 0 || to < 0 || to >= layout.layers.length) {
    return undefined;
  }
  const layers = [...layout.layers];
  const [layer] = layers.splice(index, 1);
  layers.splice(to, 0, layer);
  return { ...layout, layers };
}

/** Removes the layer at `index`; its boxes are no longer listed, so they show in Unsorted. */
export function removeLayer(layout: Layout, index: number): Layout {
  return {
    ...layout,
    layers: layout.layers.filter((_, at) => at !== index),
  };
}
