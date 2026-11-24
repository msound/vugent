// Types and requests for the vugent server's API.

export type Status = 'added' | 'modified' | 'deleted' | 'renamed' | 'unchanged';

/** What kind of change a box shows, from ADR 0004: none, only added, only removed, or both. */
export type Hue = 'none' | 'green' | 'red' | 'orange';

/** How much of a box changed: under half, at least half, or all of it. */
export type Shade = 'light' | 'medium' | 'dark';

/** How a box is colored; `shade` is absent when the hue is `none`. */
export interface Color {
  hue: Hue;
  shade?: Shade;
}

/** Lines changed in some files, and the color they give. */
export interface Counted extends Color {
  added: number;
  removed: number;
}

export interface FolderNode extends Color {
  kind: 'folder';
  name: string;
  /** Relative to the reviewed folder; empty for the reviewed folder itself. */
  path: string;
  /** Lines added in every file inside the folder. */
  added: number;
  /** Lines removed in every file inside the folder. */
  removed: number;
  /** The files directly in the folder, which its box shows when the folder stands in for a package (ADR 0011). */
  own: Counted;
  children: TreeNode[];
}

export interface FileNode extends Color {
  kind: 'file';
  name: string;
  path: string;
  status: Status;
  added: number;
  removed: number;
  binary: boolean;
  oldPath?: string;
  submodule: boolean;
  untracked: boolean;
  /** Lines in the target of the review. */
  lines: number;
}

export type TreeNode = FolderNode | FileNode;

export type LineKind = 'added' | 'removed' | 'context';

export interface Line {
  kind: LineKind;
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface Hunk {
  header: string;
  oldStart: number;
  newStart: number;
  lines: Line[];
}

export interface FileDiff {
  path: string;
  oldPath?: string;
  status: Status;
  binary: boolean;
  submodule: boolean;
  /** The hunks hold every line of the file, unless it is too large (ADR 0010). */
  whole: boolean;
  /** The old file's blob ID, to fetch its highlighting with; absent when it has no old side or is too large. */
  oldId?: string;
  /** The new file's blob ID, like `oldId`. */
  newId?: string;
  /** Whether to fetch the highlighting of each side that has an ID. */
  highlight: boolean;
  hunks: Hunk[];
}

/** A piece of a highlighted line: text, and what it is, such as `keyword`, for its color. */
export interface Piece {
  text: string;
  class?: string;
}

export interface Commit {
  sha: string;
  shortSha: string;
  /** The first line of the commit message. */
  subject: string;
  /** The author's name. */
  author: string;
  /** When it was authored, in strict ISO 8601. */
  date: string;
}

/** Where the branch left the main branch. */
export interface Base {
  /** The main branch, such as `main` or `origin/main`. */
  name: string;
  /** The short SHA of the merge-base. */
  shortSha: string;
}

/** What can be reviewed, from ADR 0005, ADR 0006 and ADR 0007. */
export interface History {
  /** The reviewed folder's name, such as `myproject`. */
  name: string;
  /** The branch's name, or null when there is no branch review. */
  branch: string | null;
  /** What the branch is compared against; null exactly when `branch` is. */
  base: Base | null;
  /** Something in the reviewed folder is uncommitted. */
  uncommitted: boolean;
  /** Something in the reviewed folder is staged. */
  staged: boolean;
  /** Something in the reviewed folder differs from the index, or is untracked. */
  unstaged: boolean;
  /** Newest first: the branch's commits, or recent ones when there is no branch. */
  commits: Commit[];
  /** The repository's web address when `origin` is on GitHub, such as `https://github.com/owner/repo`. */
  github: string | null;
}

/** Who wrote or committed a commit, and when. */
export interface Signature {
  name: string;
  email: string;
  /** Strict ISO 8601, with the committer's offset from UTC. */
  date: string;
}

/** A trailer at the end of a commit message, such as `Closes: #25`. */
export interface Trailer {
  key: string;
  value: string;
}

/** Everything the detail page of ADR 0007 shows about a commit. */
export interface CommitDetails {
  sha: string;
  shortSha: string;
  subject: string;
  /** The message after the subject, without the trailers. */
  body: string;
  trailers: Trailer[];
  author: Signature;
  committer: Signature;
}

/**
 * Which review to show: `worktree` (uncommitted changes), `index` (staged changes), `unstaged` (unstaged changes),
 * `branch`, or a commit's full SHA.
 */
export type Rev = string;

/** How the layers are drawn (ADR 0011). */
export type Shape = 'rings' | 'top-down' | 'left-right';

/** What a layer is for, which the automatic guesses use, whatever the layer is called or where it is. */
export type Role = 'model' | 'business' | 'storage' | 'entry';

/** A named group of top-level boxes, in the user's order. */
export interface Layer {
  name: string;
  role?: Role;
  /** Paths of top-level boxes, in order along the layer. */
  boxes: string[];
}

/** The team's layer layout, from the committed `.vugent.yaml` (ADR 0012). */
export interface Layout {
  version: number;
  shape: Shape;
  /** The first is the innermost ring, the top band or the left band. */
  layers: Layer[];
}

/** The layout file as the server read it: the layout, or why the file can't be read. */
export interface LayoutRead {
  /** The default layout when there is no file; absent when the file can't be read. */
  layout?: Layout;
  error?: string;
}

/** A request the server answered with an error. */
export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    const message = (await response.text()).trim();
    throw new HttpError(message || `HTTP ${response.status}`, response.status);
  }
  return response.json() as Promise<T>;
}

let version: Promise<string> | undefined;

/**
 * Which build of vugent is running, like `v0.2.0` or `v0.2.0+git.3.g90ba43f.dirty`. It cannot change while the page is
 * open, so it is asked for once; a failed request is tried again on the next call.
 */
export function fetchVersion(): Promise<string> {
  version ??= getJson<{ version: string }>('/api/version').then(
    (body) => body.version,
    (error: unknown) => {
      version = undefined;
      throw error;
    },
  );
  return version;
}

/** What can be reviewed, for the sidebar. */
export function fetchHistory(): Promise<History> {
  return getJson('/api/commits');
}

/** Every folder and file of the review `rev`. */
export function fetchTree(rev: Rev): Promise<FolderNode> {
  return getJson(`/api/tree?rev=${encodeURIComponent(rev)}`);
}

/**
 * The diff of one file of the review `rev`. A commit's diff is kept by the browser for good, so vugent's version is in
 * the URL to keep an upgrade from being served old answers.
 */
export async function fetchDiff(path: string, rev: Rev): Promise<FileDiff> {
  const query = new URLSearchParams({ path, rev, v: await fetchVersion() });
  return getJson(`/api/diff?${query}`);
}

/**
 * The lines of the blob `id` of the file at `path`, highlighted. The browser keeps them for good, since a blob never
 * changes. A working tree file that changed since its diff was fetched is not found (404).
 */
export async function fetchHighlight(
  id: string,
  path: string,
): Promise<Piece[][]> {
  const query = new URLSearchParams({ path, v: await fetchVersion() });
  const body = await getJson<{ lines: Piece[][] }>(
    `/api/highlight/${encodeURIComponent(id)}?${query}`,
  );
  return body.lines;
}

/** The team's layout, read from the working tree for every review. */
export function fetchLayout(): Promise<LayoutRead> {
  return getJson('/api/layout');
}

/** Saves the layout in `.vugent.yaml`, answering with the layout as saved. */
export async function saveLayout(layout: Layout): Promise<Layout> {
  const response = await fetch('/api/layout', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(layout),
  });
  if (!response.ok) {
    const message = (await response.text()).trim();
    throw new HttpError(message || `HTTP ${response.status}`, response.status);
  }
  return response.json() as Promise<Layout>;
}

/** A commit's message, trailers, author and committer, by its full SHA. */
export function fetchCommit(sha: string): Promise<CommitDetails> {
  return getJson(`/api/commit?rev=${encodeURIComponent(sha)}`);
}
