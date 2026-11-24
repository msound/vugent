// The team's layer layout from `.vugent.yaml` (ADR 0012), as the page holds it: read from the server, read again when
// the file changes, and saved after every change the user makes.

import { fetchLayout, saveLayout, type Layout, type LayoutRead } from './api';
import { serial } from './live';

export class TeamLayout {
  /** The layout; the default one while there is no file. Undefined until first read, or while it can't be read. */
  layout = $state<Layout | undefined>();
  /** Why the file can't be read, naming the file. Nothing can be changed meanwhile. */
  error = $state<string | undefined>();
  /** Whether the file has been read, or failed to be, at least once. */
  read = $state(false);
  /** Why the last save failed. */
  saveError = $state<string | undefined>();

  /** Saves in flight; reads that started before a save ended are dropped, so a change never flickers back. */
  private saving = 0;
  private reads = 0;
  /** Counts the changes, so that only the answer to the latest save replaces the layout. */
  private edits = 0;

  /** Reads the file again, once more if asked while reading. */
  readonly reload = serial(async () => {
    const id = ++this.reads;
    let read: LayoutRead;
    try {
      read = await fetchLayout();
    } catch (failure) {
      if (id === this.reads && this.saving === 0) {
        this.error = `Could not load the layout: ${(failure as Error).message}`;
        this.read = true;
      }
      return;
    }
    if (id === this.reads && this.saving === 0) {
      this.layout = read.layout;
      this.error = read.error;
      this.read = true;
    }
  });

  /** Whether the layout can be changed now. */
  get editable(): boolean {
    return this.layout !== undefined && this.error === undefined;
  }

  /** The latest change not yet sent to the server. */
  private pending: Layout | undefined;

  /**
   * Shows `next` at once and saves it. Saves go one at a time, and changes made meanwhile are sent together, so the
   * last change is the one that stays. The server's answer, without boxes that are gone or listed twice, replaces the
   * layout unless it changed again meanwhile. A failed save is reported and the file read again.
   */
  save(next: Layout): Promise<void> {
    if (!this.editable) {
      return Promise.resolve();
    }
    this.edits += 1;
    this.layout = next;
    this.pending = $state.snapshot(next);
    return this.flush();
  }

  private readonly flush = serial(async () => {
    const next = this.pending;
    if (next === undefined) {
      return;
    }
    this.pending = undefined;
    const edit = this.edits;
    this.saving += 1;
    this.reads += 1;
    let failed = false;
    try {
      const saved = await saveLayout(next);
      this.saveError = undefined;
      if (edit === this.edits) {
        this.layout = saved;
      }
    } catch (failure) {
      failed = true;
      this.saveError = `Could not save the layout: ${(failure as Error).message}`;
    } finally {
      this.saving -= 1;
    }
    if (failed) {
      await this.reload();
    }
  });
}
