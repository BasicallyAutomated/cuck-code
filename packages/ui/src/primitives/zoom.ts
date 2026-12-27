/** Zoom geometry for ZoomStage and its owner (Lightbox): limits, the fitted view and the pure transforms. */
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
export interface ZoomView {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
}

export const FIT: ZoomView = { zoom: 1, x: 0, y: 0 };

const clampZoom = (zoom: number): number => Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);

/** Keeps a zoomed picture covering the stage's centre: the offset never exceeds the overflow on each side. */
export function constrain(view: ZoomView, width: number, height: number): ZoomView {
  const zoom = clampZoom(view.zoom);
  const limitX = ((zoom - 1) * width) / 2;
  const limitY = ((zoom - 1) * height) / 2;
  return {
    zoom,
    x: Math.min(Math.max(view.x, -limitX), limitX),
    y: Math.min(Math.max(view.y, -limitY), limitY),
  };
}

/** Zooms to `zoom` keeping the stage point (`px`, `py`, from its centre) still under the pointer. */
export function zoomAround(view: ZoomView, zoom: number, px: number, py: number): ZoomView {
  const next = clampZoom(zoom);
  const ratio = next / view.zoom;
  return { zoom: next, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio };
}
