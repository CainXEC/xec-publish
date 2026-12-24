// =============================================================================
//  cropSquare.js — the arithmetic behind the profile-picture cropper.
//
//  The cropper shows a square frame over the photo. A "view" is the photo point at
//  the frame's center plus a zoom: { cx, cy, zoom }, in photo pixels. At zoom 1 the
//  photo's short side exactly fills the frame, so the frame can never show an empty
//  edge as long as the view is clamped. Pure, so it can be tested without a browser.
// =============================================================================

export const MAX_ZOOM = 4

/** Side of the photo square the frame covers, in photo pixels. */
export function cropSide({ w, h }, zoom) {
  return Math.min(w, h) / zoom
}

/** The nearest view that keeps the frame inside the photo. */
export function clampView(size, { cx, cy, zoom }) {
  const z = Math.min(MAX_ZOOM, Math.max(1, Number(zoom) || 1))
  const half = cropSide(size, z) / 2
  return {
    zoom: z,
    cx: Math.min(size.w - half, Math.max(half, cx)),
    cy: Math.min(size.h - half, Math.max(half, cy)),
  }
}

/** The starting view: centered, whole short side showing. */
export function initialView(size) {
  return { cx: size.w / 2, cy: size.h / 2, zoom: 1 }
}

/** Drag the photo by (dx, dy) screen pixels inside a frame `frame` pixels wide. */
export function panView(size, view, dx, dy, frame) {
  const perPixel = cropSide(size, view.zoom) / frame
  return clampView(size, { ...view, cx: view.cx - dx * perPixel, cy: view.cy - dy * perPixel })
}

/** The photo square to cut out: { x, y, side } in photo pixels. */
export function cropRect(size, view) {
  const v = clampView(size, view)
  const side = cropSide(size, v.zoom)
  return { x: v.cx - side / 2, y: v.cy - side / 2, side }
}
