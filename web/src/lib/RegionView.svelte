<script lang="ts">
  import type { Region } from './arrange';

  let { data }: { data: { region: Region; target?: boolean } } = $props();

  const region = $derived(data.region);
  /** Neighbouring layers alternate their shade, so that their edges show. */
  const odd = $derived(
    typeof region.place === 'number' && region.place % 2 === 1,
  );
  const unsorted = $derived(region.place === 'unsorted');

  /** An annulus, or a disc when the ring has no inside, as an SVG path around (outer, outer). */
  function annulus(inner: number, outer: number): string {
    const circle = (r: number) =>
      `M ${outer - r} ${outer} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
    return inner > 0 ? `${circle(outer)} ${circle(inner)}` : circle(outer);
  }
</script>

{#if region.kind === 'ring'}
  <svg
    class="region"
    class:odd
    class:target={data.target}
    width={2 * region.outer}
    height={2 * region.outer}
    viewBox="0 0 {2 * region.outer} {2 * region.outer}"
    aria-label="Layer {region.name}"
  >
    <path
      d={annulus(region.inner, region.outer)}
      fill-rule="evenodd"
      stroke-width={Math.max(2, region.label * 0.03)}
    />
    <text
      x={region.outer}
      y={region.label * 0.68}
      font-size={region.label * 0.5}
      text-anchor="middle"
    >
      {region.name}
    </text>
  </svg>
{:else}
  <div
    class="region band"
    class:odd
    class:target={data.target}
    class:unsorted
    style:width="{region.width}px"
    style:height="{region.height}px"
    style:border-width="{Math.max(2, region.label * 0.03)}px"
    style:border-radius="{region.label * 0.2}px"
    aria-label={unsorted ? 'Unsorted' : `Layer ${region.name}`}
  >
    <span
      class="label"
      style:height="{region.label}px"
      style:font-size="{region.label * 0.5}px"
      style:padding="0 {region.label * 0.3}px"
    >
      {region.name}
    </span>
  </div>
{/if}

<style>
  .region {
    display: block;
    color: var(--text-muted);
  }

  svg path {
    fill: var(--layer-fill);
    stroke: var(--layer-border);
  }

  svg.odd path {
    fill: var(--layer-fill-odd);
  }

  svg.target path {
    stroke: var(--selected-border);
  }

  svg text {
    font-weight: 600;
    fill: currentColor;
  }

  .band {
    box-sizing: border-box;
    border-style: solid;
    border-color: var(--layer-border);
    background: var(--layer-fill);
  }

  .band.odd {
    background: var(--layer-fill-odd);
  }

  .band.unsorted {
    border-style: dashed;
    background: none;
  }

  .band.target {
    border-color: var(--selected-border);
  }

  .label {
    display: flex;
    align-items: center;
    overflow: hidden;
    font-weight: 600;
    white-space: nowrap;
  }
</style>
