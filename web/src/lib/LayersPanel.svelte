<script lang="ts">
  import type { Layout } from './api';
  import { addLayer, moveLayer, removeLayer, renameLayer } from './layers';

  let {
    layout,
    editable,
    onchange,
  }: {
    layout: Layout;
    /** Whether the layout can be changed; not while `.vugent.yaml` can't be read. */
    editable: boolean;
    onchange: (next: Layout) => void;
  } = $props();

  let open = $state(false);

  /** How moving a layer reads in the layout's shape. */
  const directions = $derived(
    layout.shape === 'rings'
      ? ['Move inwards', 'Move outwards']
      : layout.shape === 'top-down'
        ? ['Move up', 'Move down']
        : ['Move left', 'Move right'],
  );

  function change(next: Layout | undefined) {
    if (next) {
      onchange(next);
    }
  }

  function rename(index: number, input: HTMLInputElement) {
    const next = renameLayer(layout, index, input.value);
    // An empty name is refused; show the name the layer kept.
    input.value = layout.layers[index].name;
    change(next);
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      open = false;
    }
  }
</script>

<div class="layers" role="presentation" {onkeydown}>
  {#if open}
    <section class="list" aria-label="Layers">
      <ol>
        {#each layout.layers as layer, index (index)}
          <li>
            <input
              value={layer.name}
              aria-label="Name of layer {index + 1}"
              disabled={!editable}
              onchange={(event) => rename(index, event.currentTarget)}
              onkeydown={(event) => {
                if (event.key === 'Enter') {
                  event.currentTarget.blur();
                }
              }}
            />
            <!-- Always there, empty for an added layer, so that the buttons line up. -->
            <span
              class="role"
              title={layer.role
                ? `Boxes vugent guesses are ${layer.role} go here`
                : undefined}
            >
              {layer.role ?? ''}
            </span>
            <button
              type="button"
              aria-label="{directions[0]}: {layer.name}"
              title={directions[0]}
              disabled={!editable || index === 0}
              onclick={() => change(moveLayer(layout, index, -1))}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label="{directions[1]}: {layer.name}"
              title={directions[1]}
              disabled={!editable || index === layout.layers.length - 1}
              onclick={() => change(moveLayer(layout, index, 1))}
            >
              ↓
            </button>
            <button
              type="button"
              aria-label="Remove layer {layer.name}"
              title="Remove the layer; its boxes go to Unsorted"
              disabled={!editable}
              onclick={() => change(removeLayer(layout, index))}
            >
              ×
            </button>
          </li>
        {/each}
      </ol>
      <button
        type="button"
        class="add"
        disabled={!editable}
        onclick={() => change(addLayer(layout))}
      >
        Add a layer
      </button>
    </section>
  {/if}
  <button
    type="button"
    class="toggle"
    aria-expanded={open}
    disabled={!editable}
    title="Add, rename, reorder or remove layers"
    onclick={() => (open = !open)}
  >
    Layers
  </button>
</div>

<style>
  .layers {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.4rem;
  }

  .list,
  .toggle {
    background: var(--bg);
    border: 1px solid var(--unchanged-border);
    border-radius: 6px;
  }

  .list {
    padding: 0.4rem;
  }

  ol {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin: 0 0 0.4rem;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  input {
    width: 11rem;
    padding: 0.15rem 0.4rem;
    font: inherit;
    font-size: 0.85rem;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--unchanged-border);
    border-radius: 4px;
  }

  input:focus-visible {
    outline: 2px solid var(--selected-border);
    outline-offset: -1px;
  }

  .role {
    width: 4.5rem;
    font-size: 0.75rem;
    color: var(--text-muted);
  }

  button {
    padding: 0.1rem 0.45rem;
    font: inherit;
    font-size: 0.85rem;
    color: var(--text-muted);
    background: none;
    border: 1px solid transparent;
    border-radius: 4px;
    cursor: pointer;
  }

  button:enabled:hover {
    color: var(--text);
    background: var(--selected-bg);
  }

  button:disabled {
    cursor: default;
    opacity: 0.4;
  }

  button:focus-visible {
    outline: 2px solid var(--selected-border);
  }

  .add {
    width: 100%;
    border-color: var(--unchanged-border);
    border-style: dashed;
  }

  .toggle {
    padding: 0.15rem 0.6rem;
    color: var(--text);
  }

  .toggle[aria-expanded='true'] {
    background: var(--selected-bg);
  }
</style>
