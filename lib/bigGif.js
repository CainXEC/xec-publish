// Sizes shared by the browser and the server for a GIF too big to send in one
// request (Vercel refuses anything over 4.5 MB). See lib/uploadParts.js.

export const PART_BYTES = 4 * 1024 * 1024
/** The biggest GIF we take. */
export const BIG_GIF_BYTES = 15 * 1024 * 1024
export const MAX_PARTS = Math.ceil(BIG_GIF_BYTES / PART_BYTES)
