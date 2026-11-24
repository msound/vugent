import { describe, expect, it } from 'vitest';
import type { FolderNode, Layout, Shape } from './api';
import { arrange, type FolderBox, type Scene } from './arrange';
import { dropTarget, moveBox, othersIn, regionAt } from './drop';
import type { Package } from './layout';

function pack(path: string): Package {
  const folder: FolderNode = {
    kind: 'folder',
    name: path,
    path,
    added: 0,
    removed: 0,
    own: { added: 0, removed: 0, hue: 'none' },
    hue: 'none',
    children: [],
  };
  return {
    path,
    folder,
    width: 400,
    height: 200,
    header: 36,
    files: [],
    collapsed: false,
  };
}

function layoutOf(shape: Shape, ...layers: string[][]): Layout {
  return {
    version: 1,
    shape,
    layers: layers.map((boxes, index) => ({ name: `L${index}`, boxes })),
  };
}

const packages = ['a', 'b', 'c', 'd', 'e'].map(pack);

function boxAt(scene: Scene, path: string): FolderBox {
  return scene.boxes.find(
    (box): box is FolderBox => box.kind === 'folder' && box.path === path,
  )!;
}

const center = (box: FolderBox) => ({
  x: box.absX + box.width / 2,
  y: box.absY + box.height / 2,
});

describe('dropTarget', () => {
  for (const shape of ['rings', 'top-down', 'left-right'] as const) {
    it(`finds the slot before or after a box in ${shape}`, () => {
      const scene = arrange(packages, layoutOf(shape, ['a'], ['b', 'c', 'd']));
      const c = boxAt(scene, 'c');
      // The way boxes go: clockwise along a ring, right in top-down bands, down in left-right bands.
      const { x, y } = center(c);
      const turn = Math.atan2(y, x);
      const [dx, dy] =
        shape === 'rings'
          ? [-Math.sin(turn), Math.cos(turn)]
          : shape === 'top-down'
            ? [1, 0]
            : [0, 1];
      const reach = Math.hypot(c.width, c.height) / 2;
      const marker = (side: number) =>
        dropTarget(scene, 'e', {
          x: x + side * dx * reach,
          y: y + side * dy * reach,
        });

      expect(marker(-1)).toMatchObject({ place: 1, index: 1 });
      expect(marker(1)).toMatchObject({ place: 1, index: 2 });
      expect(marker(1)?.marker).toBeDefined();
    });
  }

  it('leaves the dragged box out of the slots', () => {
    const scene = arrange(packages, layoutOf('top-down', ['a', 'b', 'c']));
    const c = boxAt(scene, 'c');

    // Right of c, while dragging a: c is the second of the other boxes.
    const target = dropTarget(scene, 'a', {
      x: c.absX + c.width + 5,
      y: center(c).y,
    });

    expect(target).toMatchObject({ place: 0, index: 2 });
  });

  it('drops into an empty layer or Unsorted without a marker', () => {
    const scene = arrange(packages, layoutOf('top-down', ['a'], []));
    const empty = scene.regions.find((region) => region.id === 'layer:1')!;
    const unsorted = scene.regions.find((region) => region.id === 'unsorted')!;
    const inside = (region: typeof empty) =>
      region.kind === 'band'
        ? { x: region.x + region.width / 2, y: region.y + region.height / 2 }
        : { x: region.cx, y: region.cy };

    expect(dropTarget(scene, 'a', inside(empty))).toEqual({
      place: 1,
      index: 0,
    });
    expect(dropTarget(scene, 'a', inside(unsorted))).toEqual({
      place: 'unsorted',
      index: 0,
    });
    expect(dropTarget(scene, 'a', { x: -1e6, y: -1e6 })).toBeUndefined();
  });

  it('finds rings by their distance from the middle', () => {
    const scene = arrange(packages, layoutOf('rings', ['a'], ['b']));
    const [first, second] = scene.regions;
    if (first.kind !== 'ring' || second.kind !== 'ring') {
      throw new Error('rings expected');
    }

    expect(regionAt(scene, { x: 0, y: first.outer - 1 })?.id).toBe('layer:0');
    expect(regionAt(scene, { x: first.outer + 1, y: 0 })?.id).toBe('layer:1');
    expect(regionAt(scene, { x: 0, y: -second.outer - 1 })).toBeUndefined();
  });
});

describe('guessed boxes', () => {
  it('have no slots: a drop goes before them', () => {
    const layout: Layout = {
      version: 1,
      shape: 'top-down',
      layers: [{ name: 'Edge', role: 'entry', boxes: ['a'] }],
    };
    const scene = arrange([pack('a'), pack('http'), pack('z')], layout);
    const guessed = boxAt(scene, 'http');
    expect(guessed.guessed).toBe(true);

    const target = dropTarget(scene, 'z', {
      x: guessed.absX + guessed.width + 5,
      y: center(guessed).y,
    });

    expect(target).toMatchObject({ place: 0, index: 1 });
    expect(othersIn(scene, 0, 'z').map((box) => box.path)).toEqual(['a']);
  });

  it('are written once dropped, even where they were', () => {
    const layout = layoutOf('top-down', ['a']);

    const moved = moveBox(layout, 'http', { place: 0, index: 1 }, ['a']);

    expect(moved?.layers[0].boxes).toEqual(['a', 'http']);
  });
});

describe('moveBox', () => {
  const layout = layoutOf('rings', ['a', 'b'], ['c', 'gone', 'd']);

  it('moves a box between layers, before the box it was dropped in front of', () => {
    const moved = moveBox(layout, 'a', { place: 1, index: 1 }, ['c', 'd']);

    expect(moved?.layers.map((layer) => layer.boxes)).toEqual([
      ['b'],
      ['c', 'gone', 'a', 'd'],
    ]);
  });

  it('puts a box at the end, after the last box shown', () => {
    const moved = moveBox(layout, 'a', { place: 1, index: 2 }, ['c', 'd']);

    expect(moved?.layers[1].boxes).toEqual(['c', 'gone', 'd', 'a']);
  });

  it('adds a box from Unsorted and removes one into it', () => {
    expect(
      moveBox(layout, 'e', { place: 0, index: 0 }, ['a', 'b'])?.layers[0].boxes,
    ).toEqual(['e', 'a', 'b']);
    expect(
      moveBox(layout, 'b', { place: 'unsorted', index: 0 }, [])?.layers[0]
        .boxes,
    ).toEqual(['a']);
  });

  it('writes nothing when the box stays where it was', () => {
    expect(moveBox(layout, 'b', { place: 0, index: 1 }, ['a'])).toBeUndefined();
    expect(
      moveBox(layout, 'e', { place: 'unsorted', index: 0 }, []),
    ).toBeUndefined();
  });

  it('keeps the other settings', () => {
    const moved = moveBox(layout, 'a', { place: 1, index: 0 }, ['c', 'd']);

    expect(moved?.shape).toBe('rings');
    expect(moved?.layers[0].name).toBe('L0');
  });
});
