/** Use less distant geometry, with hysteresis so zooming near a boundary does not churn tiles. */
export function sceneErrorTarget(distance: number, mobile: boolean, current = 16) {
  if (mobile) return 20;
  if (distance > 1400) return 24;
  if (distance < 1000) return 16;
  return current === 24 ? 24 : 16;
}
