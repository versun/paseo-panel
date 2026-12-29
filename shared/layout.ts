import type { WidgetSize } from "./schema";

/**
 * Use monotonic row placement instead of `dense` so resizing a widget
 * never backfills later widgets visually ahead of it.
 */
export const PANEL_GRID_AUTO_FLOW = "row" as const;

export interface WidgetGridSpan {
  cols: number;
  rows: number;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ResizePreviewInput {
  tileRect: RectLike;
  gridWidth: number;
  viewportWidth: number;
  gridCols: number;
  rowHeight: number;
  gridGap: number;
  clientX: number;
  clientY: number;
}

export interface ResizePreviewMetrics {
  originLeft: number;
  originTop: number;
  currentWidth: number;
  currentHeight: number;
  snappedWidth: number;
  snappedHeight: number;
  previewSize: WidgetSize;
}

export function getWidgetGridSpan(size: WidgetSize, gridCols: number): WidgetGridSpan {
  const safeCols = Math.max(1, gridCols);
  switch (size) {
    case "small":
      return { cols: 1, rows: 1 };
    case "medium":
      return { cols: Math.min(2, safeCols), rows: 1 };
    case "large":
      return { cols: Math.min(2, safeCols), rows: 2 };
    case "wide":
      return { cols: safeCols, rows: 1 };
  }
}

export function computeResizePreview(input: ResizePreviewInput): ResizePreviewMetrics {
  const { tileRect, gridWidth, viewportWidth, gridCols, rowHeight, gridGap, clientX, clientY } =
    input;
  const safeCols = Math.max(1, gridCols);
  const unitW = Math.max(80, (gridWidth - gridGap * (safeCols - 1)) / safeCols);
  const unitH = rowHeight;

  const rawW = Math.max(unitW * 0.65, Math.min(gridWidth, clientX - tileRect.left + 8));
  const rawH = Math.max(
    unitH * 0.65,
    Math.min(unitH * 2.35 + gridGap, clientY - tileRect.top + 8),
  );

  const colRatio = rawW / (unitW + gridGap);
  const rowRatio = rawH / (unitH + gridGap);

  let previewSize: WidgetSize;
  if (safeCols >= 4 && colRatio >= 2.35 && rowRatio < 1.65) {
    previewSize = "wide";
  } else if (rowRatio >= 1.38) {
    previewSize = "large";
  } else if (colRatio >= 1.32) {
    previewSize = "medium";
  } else {
    previewSize = "small";
  }

  const span = getWidgetGridSpan(previewSize, safeCols);
  const rawSnappedW = span.cols * unitW + (span.cols - 1) * gridGap;
  const snappedHeight = span.rows * unitH + (span.rows - 1) * gridGap;

  const maxVisibleW = Math.max(unitW * 0.65, viewportWidth - tileRect.left - 8);
  const currentWidth = Math.min(rawW, maxVisibleW);
  const snappedWidth = Math.min(rawSnappedW, maxVisibleW);

  return {
    originLeft: tileRect.left,
    originTop: tileRect.top,
    currentWidth,
    currentHeight: rawH,
    snappedWidth,
    snappedHeight,
    previewSize,
  };
}
