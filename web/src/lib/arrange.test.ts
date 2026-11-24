import { describe, expect, it } from 'vitest';
import type { FolderNode, Layout, Shape } from './api';
import {
  arrange,
  flow,
  groups,
  type FolderBox,
  type Region,
  type Scene,
} from './arrange';
import type { Package } from './layout';

function pack(path: string, width = 600, height = 300): Package {
  const folder: FolderNode = {
    kind: 'folder',
    name: path,
    path: path === '.' ? '' : path,
    added: 0,
    removed: 0,
    own: { added: 0, removed: 0, hue: 'none' },
    hue: 'none',
    children: [],
  };
  return {
    path,
    folder,
    width,
    height,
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

const tops = (scene: Scene) =>
  scene.boxes.filter((box): box is FolderBox => box.kind === 'folder');

const where = (scene: Scene) =>
  Object.fromEntries(
    tops(scene).map((box) => [box.path, [box.place, box.slot]]),
  );

function overlaps(a: FolderBox, b: FolderBox): boolean {
  return (
    a.absX < b.absX + b.width &&
    b.absX < a.absX + a.width &&
    a.absY < b.absY + b.height &&
    b.absY < a.absY + a.height
  );
}

function expectNoOverlaps(scene: Scene) {
  const boxes = tops(scene);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      expect(
        overlaps(boxes[i], boxes[j]),
        `${boxes[i].path} ${boxes[j].path}`,
      ).toBe(false);
    }
  }
}

/** Whether `box` lies inside `region`. */
function inside(box: FolderBox, region: Region): boolean {
  if (region.kind === 'band') {
    return (
      box.absX >= region.x &&
      box.absY >= region.y &&
      box.absX + box.width <= region.x + region.width &&
      box.absY + box.height <= region.y + region.height
    );
  }
  const corners = [
    [box.absX, box.absY],
    [box.absX + box.width, box.absY],
    [box.absX, box.absY + box.height],
    [box.absX + box.width, box.absY + box.height],
  ].map(([x, y]) => Math.hypot(x - region.cx, y - region.cy));
  const center = Math.hypot(
    box.absX + box.width / 2 - region.cx,
    box.absY + box.height / 2 - region.cy,
  );
  return (
    Math.max(...corners) <= region.outer - region.label &&
    (region.inner === 0 || center >= region.inner)
  );
}

function expectInsideRegions(scene: Scene) {
  const regions = new Map(
    scene.regions.map((region) => [region.place, region]),
  );
  for (const box of tops(scene)) {
    expect(inside(box, regions.get(box.place)!), box.path).toBe(true);
  }
}

const many = Array.from({ length: 14 }, (_, index) =>
  pack(
    `p${String(index).padStart(2, '0')}`,
    300 + ((index * 137) % 900),
    200 + ((index * 71) % 500),
  ),
);

describe('groups', () => {
  it('keeps the first place of a box and sorts the rest by path', () => {
    const packages = [pack('b'), pack('a'), pack('c'), pack('d')];

    const found = groups(
      packages,
      layoutOf('rings', ['c', 'gone', 'c'], ['c', 'a']),
    );

    expect(found.map((group) => group.packages.map((p) => p.path))).toEqual([
      ['c'],
      ['a'],
      ['b', 'd'],
    ]);
    expect(found.map((group) => group.place)).toEqual([0, 1, 'unsorted']);
  });
});

describe('guesses', () => {
  it('puts unlisted boxes in the first layer with the role their name suggests', () => {
    const layout: Layout = {
      version: 1,
      shape: 'rings',
      layers: [
        { name: 'Core', role: 'model', boxes: ['x'] },
        { name: 'Edge', role: 'entry', boxes: [] },
        { name: 'More edge', role: 'entry', boxes: [] },
      ],
    };
    const packages = [
      'x',
      'pkg/model',
      'b/http',
      'a/api',
      'pkg/store',
      'tools',
    ].map((path) => pack(path));

    const found = groups(packages, layout);

    expect(found.map((group) => group.packages.map((p) => p.path))).toEqual([
      ['x', 'pkg/model'],
      ['a/api', 'b/http'],
      [],
      ['pkg/store', 'tools'],
    ]);
    expect(found.map((group) => group.guessed)).toEqual([
      ['pkg/model'],
      ['a/api', 'b/http'],
      [],
      [],
    ]);
    const scene = arrange(packages, layout);
    expect(
      tops(scene)
        .filter((box) => box.guessed)
        .map((box) => box.path),
    ).toEqual(['pkg/model', 'a/api', 'b/http']);
  });

  it('never moves a listed box, and guesses nothing without a layout', () => {
    const layout = layoutOf('rings', ['internal/store']);
    const withRoles: Layout = {
      ...layout,
      layers: [
        { ...layout.layers[0], role: 'entry' },
        { name: 'S', role: 'storage', boxes: [] },
      ],
    };

    expect(where(arrange([pack('internal/store')], withRoles))).toEqual({
      'internal/store': [0, 0],
    });
    expect(where(arrange([pack('internal/store')], undefined))).toEqual({
      'internal/store': ['unsorted', 0],
    });
  });
});

describe('arrange', () => {
  it('puts everything in Unsorted without a layout', () => {
    const scene = arrange([pack('b'), pack('a')], undefined);

    expect(scene.regions.map((region) => region.id)).toEqual(['unsorted']);
    expect(where(scene)).toEqual({ a: ['unsorted', 0], b: ['unsorted', 1] });
    expectNoOverlaps(scene);
  });

  it('draws every layer, even an empty one', () => {
    const scene = arrange([pack('a')], layoutOf('rings', [], []));

    expect(scene.regions.map((region) => region.id)).toEqual([
      'layer:0',
      'layer:1',
      'unsorted',
    ]);
  });

  for (const shape of ['rings', 'top-down', 'left-right'] as const) {
    it(`places ${shape} without overlaps, each box inside its layer`, () => {
      const layout = layoutOf(
        shape,
        ['p00'],
        many.slice(1, 9).map((p) => p.path),
        [],
        many.slice(9, 12).map((p) => p.path),
      );

      const scene = arrange(many, layout);

      expectNoOverlaps(scene);
      expectInsideRegions(scene);
      expect(where(scene).p05).toEqual([1, 4]);
      expect(where(scene).p13).toEqual(['unsorted', 1]);
      // The same layout and boxes always give the same canvas.
      expect(arrange(many, layout)).toEqual(scene);
    });
  }

  it('keeps rings apart and the first layer innermost', () => {
    const scene = arrange(many, layoutOf('rings', ['p00', 'p01'], ['p02']));
    const [first, second] = scene.regions;

    expect(first.kind === 'ring' && first.inner).toBe(0);
    expect(
      second.kind === 'ring' && first.kind === 'ring' && second.inner,
    ).toBe(first.kind === 'ring' && first.outer);
  });

  it('goes clockwise from twelve o’clock', () => {
    const paths = ['p01', 'p02', 'p03', 'p04'];
    const scene = arrange(many, layoutOf('rings', [], paths));
    const angle = (path: string) => {
      const box = tops(scene).find((b) => b.path === path)!;
      const turn = Math.atan2(
        box.absY + box.height / 2,
        box.absX + box.width / 2,
      );
      // Clockwise from twelve o'clock, as screen y grows downwards.
      return (turn + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
    };

    const angles = paths.map(angle);

    expect(angles[0]).toBeCloseTo(0);
    expect([...angles].sort((a, b) => a - b)).toEqual(angles);
  });

  it('slides the boxes after a box that grows, never reordering them', () => {
    const layout = layoutOf('top-down', ['a', 'b', 'c', 'd']);
    const boxes = (b: Package) => [
      pack('a', 400),
      b,
      pack('c', 400),
      pack('d', 400),
    ];
    const before = arrange(boxes(pack('b', 400)), layout);
    const after = arrange(boxes(pack('b', 400, 900)), layout);

    const at = (scene: Scene, path: string) =>
      tops(scene).find((box) => box.path === path)!;
    for (const path of ['a', 'b', 'c']) {
      expect([at(after, path).absX, at(after, path).absY]).toEqual([
        at(before, path).absX,
        at(before, path).absY,
      ]);
    }
    expect(at(after, 'd').absX).toBe(at(before, 'd').absX);
    expect(at(after, 'd').absY).toBeGreaterThan(at(before, 'd').absY);
  });

  it('puts Unsorted to the right of the layers, or below left-right bands', () => {
    for (const [shape, below] of [
      ['rings', false],
      ['top-down', false],
      ['left-right', true],
    ] as const) {
      const scene = arrange(many, layoutOf(shape, ['p00'], ['p01']));
      const unsorted = scene.regions.find(
        (region) => region.id === 'unsorted',
      )!;
      const layers = scene.regions.filter((region) => region.id !== 'unsorted');
      const right = Math.max(
        ...layers.map((r) =>
          r.kind === 'ring' ? r.cx + r.outer : r.x + r.width,
        ),
      );
      const bottom = Math.max(
        ...layers.map((r) =>
          r.kind === 'ring' ? r.cy + r.outer : r.y + r.height,
        ),
      );
      if (unsorted.kind !== 'band') {
        throw new Error('Unsorted is a band');
      }
      if (below) {
        expect(unsorted.y).toBeGreaterThan(bottom);
      } else {
        expect(unsorted.x).toBeGreaterThan(right);
      }
    }
  });

  it('places the files inside their box', () => {
    const withFiles: Package = {
      ...pack('a'),
      files: [
        {
          file: {
            kind: 'file',
            name: 'x.ts',
            path: 'a/x.ts',
            status: 'added',
            added: 1,
            removed: 0,
            binary: false,
            submodule: false,
            untracked: false,
            lines: 1,
            hue: 'green',
            shade: 'dark',
          },
          x: 10,
          y: 40,
        },
      ],
    };

    const scene = arrange([withFiles], layoutOf('top-down', ['a']));
    const [box, file] = scene.boxes;

    expect(file).toMatchObject({
      id: 'f:a/x.ts',
      parentId: 'd:a',
      x: 10,
      y: 40,
      absX: box.absX + 10,
      absY: box.absY + 40,
      revealZoom: box.kind === 'folder' ? box.openZoom : NaN,
    });
  });
});

describe('collapsed boxes', () => {
  const file = (path: string) => ({
    file: {
      kind: 'file' as const,
      name: path.split('/').pop()!,
      path,
      status: 'unchanged' as const,
      added: 0,
      removed: 0,
      binary: false,
      submodule: false,
      untracked: false,
      lines: 1,
      hue: 'none' as const,
    },
    x: 10,
    y: 40,
  });
  const quiet: Package = {
    ...pack('quiet'),
    files: [file('quiet/a.go')],
    collapsed: true,
  };
  const busy: Package = { ...pack('busy'), files: [file('busy/b.go')] };
  const layout = layoutOf('top-down', ['quiet', 'busy']);

  it('keep their size and slot but leave their files out until opened', () => {
    const closed = arrange([quiet, busy], layout);
    const opened = arrange([quiet, busy], layout, new Set(['quiet']));

    expect(closed.boxes.map((box) => box.id)).toEqual([
      'd:quiet',
      'd:busy',
      'f:busy/b.go',
    ]);
    expect(boxOf(closed, 'quiet')).toMatchObject({
      collapsed: true,
      files: 1,
      openZoom: Infinity,
    });
    expect(opened.boxes.map((box) => box.id)).toEqual([
      'd:quiet',
      'f:quiet/a.go',
      'd:busy',
      'f:busy/b.go',
    ]);
    expect(boxOf(opened, 'quiet').collapsed).toBe(false);
    // Opening moves nothing.
    for (const path of ['quiet', 'busy']) {
      const [a, b] = [boxOf(closed, path), boxOf(opened, path)];
      expect([a.absX, a.absY, a.width, a.height]).toEqual([
        b.absX,
        b.absY,
        b.width,
        b.height,
      ]);
    }
  });
});

function boxOf(scene: Scene, path: string): FolderBox {
  return tops(scene).find((box) => box.path === path)!;
}

describe('flow', () => {
  it('wraps into another row once a row is full', () => {
    const size = { width: 100, height: 50 };

    const { places, depth } = flow([size, size, size], 300);

    expect(places).toEqual([
      { along: 0, across: 0 },
      { along: 160, across: 0 },
      { along: 0, across: 110 },
    ]);
    expect(depth).toBe(160);
  });
});
