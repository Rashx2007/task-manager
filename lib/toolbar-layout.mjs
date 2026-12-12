// Pure flow-layout math for the main toolbar (no DOM, no fs).
// Design: every cluster starts with a fixed-width label chip on the cluster's
// first row. Buttons keep a uniform width within their cluster, sized to the
// longest label but capped so short one-word buttons stay narrow. A cluster
// wraps onto a second row only when it must, and the wrapped row starts under
// the first button of the cluster (after the label column on row one).

export const TOOLBAR_LABEL_WIDTH = 92;
export const TOOLBAR_GAP = 6;
export const TOOLBAR_MIN_BUTTON_WIDTH = 84;
export const TOOLBAR_MAX_BUTTON_WIDTH = 172;

const round8 = (n) => Math.ceil(n / 8) * 8;

// Rough rendered width of a toolbar button at the UI font size, rounded up
// to a multiple of 8 so sibling buttons align on a uniform width.
export function estimateButtonWidth(label, hasIcon = true) {
  const text = String(label || '').trim();
  const textWidth = Array.from(text).reduce((sum, ch) => sum + (ch === ' ' ? 4 : 7.2), 0);
  const raw = 14 + (hasIcon ? 26 : 0) + textWidth;
  return Math.min(TOOLBAR_MAX_BUTTON_WIDTH, round8(Math.max(TOOLBAR_MIN_BUTTON_WIDTH, raw)));
}

// Uniform width for one cluster: the widest natural button width, but a
// cluster whose labels are all short still gets one shared width.
export function uniformButtonWidth(labels) {
  const widths = (labels || []).map((l) => estimateButtonWidth(l));
  if (!widths.length) return TOOLBAR_MIN_BUTTON_WIDTH;
  return Math.max(...widths);
}

// Short (single-word, ignoring ZWNJ) labels all share one narrow uniform
// width; longer labels keep their natural estimated width.
export const TOOLBAR_ONE_WORD_WIDTH = 88;
export function buttonWidthFor(label) {
  const text = String(label || '').trim();
  if (!text.includes(' ')) return TOOLBAR_ONE_WORD_WIDTH;
  return estimateButtonWidth(text);
}

// Lays clusters out left-to-right (RTL flow) inside the given container width.
// Returns per-cluster rows of button ids plus each button's width.
// Row 1 of a cluster reserves TOOLBAR_LABEL_WIDTH for its label chip (only
// when there is room); later rows start at the first button column so the
// horizontal spacing of row 2 continues the grid of row 1. When the container
// is wide (>= 1100px) the whole toolbar is compressed into exactly two rows;
// otherwise each cluster flows on its own and may wrap further. When the
// container is too narrow for the label chip (< 480px) labels are dropped and
// buttons flow alone.
export function layoutToolbarFlow(clusters, containerWidth) {
  const width = Math.max(0, Number(containerWidth) || 0);
  const showLabels = width >= 480;
  const labelW = showLabels ? TOOLBAR_LABEL_WIDTH : 0;
  const wide = width >= 1100;

  const layoutOne = (cluster, availableWidth, firstRowOffset) => {
    const widths = {};
    (cluster.ids || []).forEach((id, i) => { widths[id] = buttonWidthFor((cluster.labels || [])[i] || ''); });
    const rows = [];
    let row = [];
    let used = firstRowOffset;
    for (const id of cluster.ids) {
      const add = (row.length ? TOOLBAR_GAP : 0) + widths[id];
      if (row.length && used + add > availableWidth) {
        rows.push(row);
        row = [];
        used = 0;
      }
      row.push(id);
      used += (row.length > 1 ? TOOLBAR_GAP : 0) + widths[id];
    }
    if (row.length) rows.push(row);
    return { widths, rows };
  };

  let out;
  if (wide && clusters.length > 1) {
    // Two-row wide mode: row one holds the first two clusters (عملیات کار then
    // جستجو و نمایش); every remaining cluster flows on row two.
    const bands = [clusters.slice(0, 2), clusters.slice(2)];

    out = [];
    const bandLayouts = bands.map((bandClusters, bandIdx) => {
      let cursor = 0;
      return bandClusters.map((cluster) => {
        const laid = layoutOne(cluster, width - cursor, showLabels ? labelW + TOOLBAR_GAP : 0);
        const bandRowWidth = laid.rows.reduce((max, r) => {
          const rowWidth = r.reduce((s, id) => s + laid.widths[id], 0) + ((r.length - 1) * TOOLBAR_GAP);
          return Math.max(max, rowWidth);
        }, 0);
        cursor += (showLabels ? labelW + TOOLBAR_GAP : 0) + bandRowWidth + TOOLBAR_GAP * 2;
        return { cluster, laid, band: bandIdx };
      });
    });

    clusters.forEach((cluster) => {
      const found = bandLayouts.flat().find((b) => b.cluster === cluster);
      const laid = found?.laid || layoutOne(cluster, width, showLabels ? labelW + TOOLBAR_GAP : 0);
      out.push({
        id: cluster.id,
        label: cluster.label,
        buttonWidth: uniformButtonWidth(cluster.labels),
        widths: laid.widths,
        rows: laid.rows,
        showLabel: showLabels,
        band: found?.band ?? 0,
      });
    });
  } else {
    out = clusters.map((cluster) => {
      const laid = layoutOne(cluster, width, showLabels ? labelW + TOOLBAR_GAP : 0);
      return {
        id: cluster.id,
        label: cluster.label,
        buttonWidth: uniformButtonWidth(cluster.labels),
        widths: laid.widths,
        rows: laid.rows,
        showLabel: showLabels,
        band: 0,
      };
    });
  }
  const maxClusterRows = out.reduce((max, c) => Math.max(max, c.rows.length), 0);
  const totalRows = wide ? Math.max(2, maxClusterRows) : maxClusterRows;
  return { clusters: out, totalRows, showLabels, wide };
}
