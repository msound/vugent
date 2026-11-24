// Measures the top-level boxes of ADR 0011: every folder that holds files directly stands in for a package, and is a
// box of its own holding those files. elkjs packs each box's files in a Web Worker, the same way every time for the
// same contents (ADR 0012). Where the boxes go on the canvas is decided by `arrange`.
//
// Every file is drawn the same size, in name order, so how a box's files are packed depends only on how many there
// are. Each number of files is packed once and kept for the page's lifetime: a service of 10,000 files has a few
// hundred such numbers, and a live update usually has none that are new. A box with nothing changed in it is
// collapsed (#46): it is given the size it has open, so opening it moves nothing, but its files aren't drawn.

import ELK, { type ElkNode } from 'elkjs/lib/elk-api';
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { FileNode, FolderNode } from './api';

/** Every file is drawn the same size, in canvas units. */
export const FILE_WIDTH = 240;
export const FILE_HEIGHT = 60;

/** A box shows its contents once its smaller side is drawn at least this many pixels on screen. */
export const OPEN_PIXELS = 200;

/** The path of the box for the files directly in the reviewed folder. */
export const ROOT_BOX = '.';

/** A file placed inside its package box. */
export interface PlacedFile {
  file: FileNode;
  /** Position relative to the package box. */
  x: number;
  y: number;
}

/** A top-level box, measured but not yet placed on the canvas. */
export interface Package {
  /** The folder's path relative to the reviewed folder, or `.` for the reviewed folder itself. */
  path: string;
  folder: FolderNode;
  width: number;
  height: number;
  /** Height of the band at the top that holds the box's name. */
  header: number;
  files: PlacedFile[];
  /** Nothing changed in the box's own files in this review, so its files are only drawn once the user opens it. */
  collapsed: boolean;
}

/** How a box with some number of files is packed: its size, and where each file goes, in name order. */
interface Packing {
  width: number;
  height: number;
  header: number;
  places: { x: number; y: number }[];
}

/** Packings by number of files, for the page's lifetime. */
const packings = new Map<number, Packing>();

/** Every folder of `root` that holds files directly, `root` included, ordered by path. */
export function packagesOf(root: FolderNode): FolderNode[] {
  const found: FolderNode[] = [];
  const visit = (folder: FolderNode) => {
    if (folder.children.some((child) => child.kind === 'file')) {
      found.push(folder);
    }
    for (const child of folder.children) {
      if (child.kind === 'folder') {
        visit(child);
      }
    }
  };
  visit(root);
  return found.sort((a, b) => comparePaths(pathOf(a), pathOf(b)));
}

/** The box path of a folder: its path, or `.` for the reviewed folder. */
export function pathOf(folder: FolderNode): string {
  return folder.path === '' ? ROOT_BOX : folder.path;
}

/** Orders paths as text, the same in every browser. */
export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The files directly in `folder`, in the server's order (by name). */
function filesOf(folder: FolderNode): FileNode[] {
  return folder.children.filter(
    (child): child is FileNode => child.kind === 'file',
  );
}

interface Spacing {
  header: number;
  padding: number;
}

/**
 * The band holding a box's name and the gaps around its files grow with the box, so that its name is as readable on
 * screen as its files when it opens, whatever its size.
 */
export function spacingFor(files: number): Spacing {
  // Packing leaves some space unused.
  const side = Math.sqrt(1.3 * files * FILE_WIDTH * FILE_HEIGHT);
  const header = Math.max(FILE_HEIGHT * 0.6, side * 0.05);
  const padding = Math.max(FILE_HEIGHT * 0.2, header * 0.3);
  return { header, padding };
}

let elk: InstanceType<typeof ELK> | undefined;

/** Measures every top-level box of `root` and places the files inside each one. */
export async function measure(root: FolderNode): Promise<Package[]> {
  const folders = packagesOf(root);
  await pack(folders.map((folder) => filesOf(folder).length));
  return folders.map((folder) => {
    const files = filesOf(folder);
    const packing = packings.get(files.length)!;
    return {
      path: pathOf(folder),
      folder,
      width: packing.width,
      height: packing.height,
      header: packing.header,
      files: files.map((file, at) => ({ file, ...packing.places[at] })),
      collapsed: folder.own.hue === 'none',
    };
  });
}

/** Packs, with elkjs, every number of files in `counts` that hasn't been packed yet. */
async function pack(counts: number[]) {
  const fresh = [...new Set(counts)].filter((count) => !packings.has(count));
  if (fresh.length === 0) {
    return;
  }
  elk ??= new ELK({ workerUrl: elkWorkerUrl });
  const spacing = fresh.map(spacingFor);
  const graph: ElkNode = {
    id: 'root',
    // Only the boxes' insides matter; the boxes themselves are placed by `arrange`.
    layoutOptions: { 'elk.algorithm': 'fixed' },
    children: fresh.map((count, index) => ({
      id: `n:${count}`,
      layoutOptions: packing(spacing[index]),
      children: Array.from({ length: count }, (_, at) => ({
        id: `f:${count}:${at}`,
        width: FILE_WIDTH,
        height: FILE_HEIGHT,
      })),
    })),
  };
  const result = await elk.layout(graph);
  const byId = new Map((result.children ?? []).map((box) => [box.id, box]));
  fresh.forEach((count, index) => {
    const box = byId.get(`n:${count}`)!;
    const places = new Map(
      (box.children ?? []).map((child) => [
        child.id,
        { x: child.x ?? 0, y: child.y ?? 0 },
      ]),
    );
    packings.set(count, {
      width: box.width ?? FILE_WIDTH,
      height: box.height ?? FILE_HEIGHT,
      header: spacing[index].header,
      places: Array.from({ length: count }, (_, at) =>
        places.get(`f:${count}:${at}`)!,
      ),
    });
  });
}

function packing(space: Spacing): Record<string, string> {
  return {
    'elk.algorithm': 'rectpacking',
    'elk.aspectRatio': '1.6',
    'elk.spacing.nodeNode': String(space.padding),
    'elk.padding': `[top=${space.header},left=${space.padding},bottom=${space.padding},right=${space.padding}]`,
  };
}
