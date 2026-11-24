// Measures the top-level boxes of ADR 0011: every folder that holds files directly stands in for a package, and is a
// box of its own holding those files. elkjs packs each box's files in a Web Worker, the same way every time for the
// same contents (ADR 0012). Where the boxes go on the canvas is decided by `arrange`.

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
}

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
  elk ??= new ELK({ workerUrl: elkWorkerUrl });

  const folders = packagesOf(root);
  const spacing = folders.map((folder) => spacingFor(filesOf(folder).length));
  const graph: ElkNode = {
    id: 'root',
    // Only the boxes' insides matter; the boxes themselves are placed by `arrange`.
    layoutOptions: { 'elk.algorithm': 'fixed' },
    children: folders.map((folder, index) => ({
      id: `d:${index}`,
      layoutOptions: packing(spacing[index]),
      children: filesOf(folder).map((file, at) => ({
        id: `f:${index}:${at}`,
        width: FILE_WIDTH,
        height: FILE_HEIGHT,
      })),
    })),
  };
  const result = await elk.layout(graph);

  return (result.children ?? []).map((box, index) => {
    const folder = folders[index];
    const files = filesOf(folder);
    return {
      path: pathOf(folder),
      folder,
      width: box.width ?? FILE_WIDTH,
      height: box.height ?? FILE_HEIGHT,
      header: spacing[index].header,
      files: (box.children ?? []).map((child, at) => ({
        file: files[at],
        x: child.x ?? 0,
        y: child.y ?? 0,
      })),
    };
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
