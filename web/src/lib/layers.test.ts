import { describe, expect, it } from 'vitest';
import type { Layout } from './api';
import { addLayer, moveLayer, removeLayer, renameLayer } from './layers';

const layout: Layout = {
  version: 1,
  shape: 'rings',
  layers: [
    { name: 'Model', role: 'model', boxes: ['domain'] },
    { name: 'Business', role: 'business', boxes: ['service'] },
    { name: 'Entry', role: 'entry', boxes: ['http', 'cmd'] },
  ],
};

const names = (next: Layout | undefined) =>
  next?.layers.map((layer) => layer.name);

describe('layers', () => {
  it('adds a layer without a role at the end', () => {
    const next = addLayer(layout);

    expect(next.layers[3]).toEqual({ name: 'New layer', boxes: [] });
    expect(next.layers.slice(0, 3)).toEqual(layout.layers);
  });

  it('renames a layer, keeping its role and boxes', () => {
    const next = renameLayer(layout, 1, '  Use cases ');

    expect(next?.layers[1]).toEqual({
      name: 'Use cases',
      role: 'business',
      boxes: ['service'],
    });
  });

  it('ignores an empty or unchanged name', () => {
    expect(renameLayer(layout, 1, '  ')).toBeUndefined();
    expect(renameLayer(layout, 1, 'Business')).toBeUndefined();
  });

  it('moves a layer, keeping its role and boxes', () => {
    const next = moveLayer(layout, 2, -2);

    expect(names(next)).toEqual(['Entry', 'Model', 'Business']);
    expect(next?.layers[0]).toEqual(layout.layers[2]);
    expect(moveLayer(layout, 0, -1)).toBeUndefined();
    expect(moveLayer(layout, 2, 1)).toBeUndefined();
  });

  it('removes a layer, even one with a role', () => {
    const next = removeLayer(layout, 0);

    expect(names(next)).toEqual(['Business', 'Entry']);
    expect(next.layers.flatMap((layer) => layer.boxes)).not.toContain('domain');
  });

  it('leaves the layout it was given alone', () => {
    const copy = structuredClone(layout);

    addLayer(layout);
    renameLayer(layout, 0, 'Core');
    moveLayer(layout, 0, 1);
    removeLayer(layout, 0);

    expect(layout).toEqual(copy);
  });
});
