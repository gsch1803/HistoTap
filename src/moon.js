/**
 * Pixel-art moon matching the current synodic phase.
 * Drawn on a tiny canvas and scaled up with image-rendering: pixelated.
 *
 * Demo: set RANDOM_MOON_FOR_DEMO = false to use the real timed phase again.
 */

const SYNODIC = 29.53058867;
/** Approximate new moon: 2000-01-06 18:14 UTC */
const REF_NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14, 0);

/**
 * When true, pick a stable random visible phase once per page load (demo).
 * Production uses the real synodic phase for "today".
 */
export const RANDOM_MOON_FOR_DEMO = false;

/**
 * Temporary: force a full moon so placement can be checked on phone.
 * Set back to false when positioning looks right.
 */
export const FORCE_FULL_MOON = true;

/** @type {number | null} phase 0–1, set once when randomizing */
let demoPhase = null;

function demoMoonPhase() {
  if (demoPhase == null) {
    // Force a clearly visible demo phase (prefer near-full; skip new / near-new).
    const choices = [0.45, 0.5, 0.55, 0.65, 0.75];
    demoPhase = choices[Math.floor(Math.random() * choices.length)];
  }
  return phaseFromFraction(demoPhase);
}

/**
 * @param {number} phase 0 = new, 0.5 = full
 */
function phaseFromFraction(phase) {
  const age = phase * SYNODIC;
  const illuminated = 0.5 * (1 - Math.cos(2 * Math.PI * phase));
  const waxing = phase < 0.5;
  let name = "Full Moon";
  if (illuminated < 0.03) name = "New Moon";
  else if (illuminated < 0.35) name = waxing ? "Waxing Crescent" : "Waning Crescent";
  else if (illuminated < 0.65) name = waxing ? "First Quarter" : "Last Quarter";
  else if (illuminated < 0.97) name = waxing ? "Waxing Gibbous" : "Waning Gibbous";
  return { phase, age, illuminated, waxing, name };
}

/**
 * @param {Date} [date]
 * @returns {{ phase: number, age: number, illuminated: number, waxing: boolean, name: string }}
 */
export function moonPhaseInfo(date = new Date()) {
  if (FORCE_FULL_MOON) return phaseFromFraction(0.5);
  if (RANDOM_MOON_FOR_DEMO) return demoMoonPhase();
  const days = (date.getTime() - REF_NEW_MOON_MS) / 86_400_000;
  const age = ((days % SYNODIC) + SYNODIC) % SYNODIC;
  return phaseFromFraction(age / SYNODIC);
}

/**
 * Draw an N×N pixel moon into a canvas (caller scales via CSS).
 * @param {HTMLCanvasElement} canvas
 * @param {Date} [date]
 * @param {number} [size=24]
 */
export function drawPixelMoon(canvas, date = new Date(), size = 24) {
  const info = moonPhaseInfo(date);
  const ctx = canvas.getContext("2d");
  if (!ctx) return info;
  canvas.width = size;
  canvas.height = size;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, size, size);

  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const r = size * 0.42;
  // Daytime moon: medium gray with crater contrast (blends into blue sky)
  const lit = [168, 172, 178];
  const litMid = [154, 158, 164];
  const rim = [186, 190, 196];
  // +1 at new (terminator at bright limb), -1 at full (no shadow)
  const t = 1 - 2 * info.illuminated;

  // Crater disks: [ux, uy, radiusFrac] — maria + smaller pocks
  const craters = [
    [0.18, -0.22, 0.28], // Mare Imbrium-ish
    [-0.28, 0.08, 0.22],
    [0.32, 0.28, 0.16],
    [-0.08, 0.36, 0.14],
    [0.05, -0.42, 0.12],
    [-0.38, -0.28, 0.1],
    [0.42, -0.05, 0.09],
    [-0.15, -0.05, 0.08],
    [0.22, 0.08, 0.07],
    [-0.32, 0.32, 0.06],
    [0.12, 0.42, 0.05],
    [0.0, 0.12, 0.05],
    [-0.45, 0.0, 0.05],
    [0.35, -0.35, 0.04],
    [-0.2, -0.4, 0.04],
  ];

  function inCrate(x, y) {
    for (const [ux, uy, rf] of craters) {
      const ccx = cx + ux * r;
      const ccy = cy + uy * r;
      const cr = Math.max(0.6, rf * r);
      const ddx = x - ccx;
      const ddy = y - ccy;
      if (ddx * ddx + ddy * ddy <= cr * cr) {
        // Darker floor; slightly lighter rim ring
        const d = Math.sqrt(ddx * ddx + ddy * ddy);
        if (d > cr - 0.85) return "rim";
        return "floor";
      }
    }
    return null;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 > r * r) continue;

      const chord = Math.sqrt(Math.max(0, r * r - dy * dy));
      const termX = info.waxing ? cx + t * chord : cx - t * chord;
      const isLit = info.waxing ? x + 0.01 >= termX : x - 0.01 <= termX;
      if (!isLit) continue; // unlit face vanishes into blue sky

      const onRim = Math.sqrt(d2) > r - 0.9;
      const crater = inCrate(x, y);
      let c = onRim ? rim : lit;
      if (crater === "floor") c = [118, 122, 128];
      else if (crater === "rim") c = [140, 144, 150];
      else if ((x + y) % 5 === 0) c = litMid; // subtle mottling

      ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},0.8)`;
      ctx.fillRect(x, y, 1, 1);
    }
  }

  return info;
}
