/** PageFrame's fit: how far a device-sized page shrinks to fit its box. */
/** The scale that fits `size` into `room` (never above 1); 1 with nothing to fit. */
export function fitScale(
  size: { readonly width: number; readonly height: number } | null,
  room: { readonly width: number; readonly height: number },
): number {
  if (size === null || room.width <= 0 || room.height <= 0) return 1;
  return Math.min(1, room.width / size.width, room.height / size.height);
}
