import { Mesh, Polygon2D, loftShell, ringFace, ringFaceBetween, earClip, resamplePolygon, insetCellSides } from './mesh.js';
import { roundedRect, roundedRectPerCorner, regularPolygon, profileFor } from './shapeProfiles.js';
import { triangulate } from './logoVector.js';
import { baseOutlineFor } from './baseShapes.js';

// Every profile that gets connected to another one (via ringFace/loftShell)
// in this file is resampled to this many points first, so a hexagon's 6
// points, a heart's 64, and the base's own square cell can all be used
// together — see resamplePolygon() in mesh.js for why that's necessary.
const RESAMPLE_N = 64;

// Solid floor under the switch clearance shaft: what the bottom of a
// pressed-in switch rests on. It was a fixed 0.6mm (three printed layers),
// and a switch could be pushed straight through it; it's now a setting,
// floorThicknessMM, defaulting to 2mm.
export function floorThicknessFor(settings) {
  return settings.floorThicknessMM ?? 2.0;
}

// Real MX switches need genuine vertical room below the plate for the
// lower housing to travel into before the clips can engage — this is a
// hard, non-negotiable minimum, not a nice-to-have, and it's reserved
// FIRST (bottom-up: floor, then clearance shaft, then plate thickness) —
// only whatever height remains at the top is available for the (purely
// cosmetic) recess. Exported so app.js can use the exact same formula to
// pick a sensible starting value for recessDepthMM, rather than a
// hand-picked number that could drift out of sync with this reservation
// as settings change.
export function maxSafeRecessDepth(settings) {
  const reservedBelowRecess = floorThicknessFor(settings) + settings.clearanceHeightMM + settings.plateThicknessMM;
  return Math.max(0.2, settings.baseThicknessMM - reservedBelowRecess);
}

// The base's vertical stack under each cap, bottom-up: the solid floor,
// the switch clearance shaft, the plate the switch clips into, then the
// recess the cap nests in. Shared by buildBlock() (which cuts it) and the
// keyring (which checks whether the lug reaches the recess), so they
// always agree. recessFloorZ is the plate's top surface, where a switch's
// housing rests once clipped in.
export function baseStackFor(settings) {
  const thickness = settings.baseThicknessMM;
  const recessDepth = Math.min(settings.recessDepthMM, maxSafeRecessDepth(settings), thickness * 0.5);
  const recessFloorZ = thickness - recessDepth; // top of the plate
  const floorZ = floorThicknessFor(settings);   // top of the solid floor
  const plateThickness = Math.min(settings.plateThicknessMM, recessFloorZ - floorZ - 0.5);
  const plateZ = recessFloorZ - plateThickness; // bottom of the plate
  return { recessDepth, recessFloorZ, plateZ, floorZ };
}


// How much bigger than a cap's own bottom footprint its recess is cut —
// shared between buildBlock() (which cuts the recess) and the keyring
// overlap clamp (which needs to know how close that recess comes to the
// base's outer edge). These drifting out of sync is exactly how the lug
// ended up able to intersect the recess after the recess feature was
// added later without this clamp being updated to match.
// The gap on each side between a cap and its recess wall is the Key
// clearance setting (keyClearanceMM): 0.3mm until 10/18/2026, when printed
// caps sometimes rubbed the walls; now 0.45mm by default (12/16/2026a tried
// 0.35mm and 12/16/2026b put it back: printed keys bulge in the middle of
// their sides, so the middle gap needs the room).
export const DEFAULT_KEY_CLEARANCE_MM = 0.45;
export function keyClearanceFor(settings) {
  return Math.max(0, settings.keyClearanceMM ?? DEFAULT_KEY_CLEARANCE_MM);
}
const recessClearance = (settings) => 2 * keyClearanceFor(settings);

// The switch's top housing is 15.6mm square where it sits on the plate.
// The recess has to let the whole switch pass down through it to clip into
// the plate, so it's never narrower than this square plus clearance.
const SWITCH_HOUSING_MM = 15.6;
const SWITCH_POCKET_CLEARANCE_MM = 0.3;

// The recess outline for one cap, centred on the origin: the cap's own
// shape (plus the key clearance on each side), combined with a square the switch
// housing fits through. For a square cap the square already fits inside
// the cap's shape, so the cap outline is returned exactly as before. For
// every other shape it didn't: a round cap's recess is 18.6mm across, but
// the switch's square is 22mm corner to corner, so a real switch couldn't
// go in (from 24 of 64 points around the housing outside a round recess,
// to 60 of 64 for a star). Those recesses now get the square's corners
// added: a round recess with four square corners, and so on.
//
// Both outlines are star-shaped around the centre, so the combined edge in
// any direction is whichever outline reaches farther. It's built exactly
// by sampling that at every corner of both outlines plus each point where
// they cross: between two neighbouring samples one outline is outermost
// the whole way, along one of its own straight edges.
export function recessOutlineFor(shape, settings) {
  // The recess is the cap's outline grown by the key clearance on every
  // side, so its corners are rounder by that much too (radius + clearance).
  // Until 12/07/2026 the recess reused the cap's own radius, which left the
  // gap 0.45mm on the sides but about 0.64mm at the corners of a 6mm-radius
  // cap.
  const capOutline = resamplePolygon(profileFor(shape, settings.capWidthMM + recessClearance(settings), settings.cornerRadiusMM + keyClearanceFor(settings)), RESAMPLE_N);
  // A display piece's recess is the cap's outline blown up; its real-size
  // switches go in through the recess floor, well inside it. The gap to the
  // cap is a real one (display.sideClearance mm at full size), not the
  // normal gap blown up, so the recess walls keep the cap from being
  // knocked sideways on its switches.
  if (settings.display) {
    const D = settings.display;
    return resamplePolygon(profileFor(shape, settings.capWidthMM + 2 * D.sideClearance / D.scale, settings.cornerRadiusMM + D.sideClearance / D.scale), RESAMPLE_N);
  }
  const pocketSize = SWITCH_HOUSING_MM + 2 * SWITCH_POCKET_CLEARANCE_MM;
  const pocket = resamplePolygon(roundedRect(pocketSize, pocketSize, 0.5), RESAMPLE_N);

  // Distance from the centre to an outline along direction a.
  const reach = (poly, a) => {
    const dx = Math.cos(a), dy = Math.sin(a), P = poly.points;
    let best = 0;
    for (let k = 0; k < P.length; k++) {
      const [x1, y1] = P[k], [x2, y2] = P[(k + 1) % P.length];
      const ex = x2 - x1, ey = y2 - y1, den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-15) continue;
      const t = (x1 * ey - y1 * ex) / den, u = (x1 * dy - y1 * dx) / den;
      if (t > 0 && u >= -1e-12 && u <= 1 + 1e-12) best = Math.max(best, t);
    }
    return best;
  };
  const inside = (P, [x, y]) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) c = !c; } return c; };
  if (pocket.points.every((p) => inside(capOutline.points, p))) return capOutline;

  const norm = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  let angles = [...capOutline.points, ...pocket.points].map(([x, y]) => norm(Math.atan2(y, x))).sort((a, b) => a - b);
  angles = angles.filter((a, k) => k === 0 || a - angles[k - 1] > 1e-9);
  const diff = (a) => reach(capOutline, a) - reach(pocket, a);
  const withCrossings = [];
  for (let k = 0; k < angles.length; k++) {
    const a0 = angles[k], a1 = k + 1 < angles.length ? angles[k + 1] : angles[0] + 2 * Math.PI;
    withCrossings.push(a0);
    const d0 = diff(a0), d1 = diff(a1);
    if ((d0 > 0 && d1 < 0) || (d0 < 0 && d1 > 0)) { // the outlines cross between these two
      let lo = a0, hi = a1;
      for (let it = 0; it < 60; it++) { const mid = (lo + hi) / 2; if ((diff(mid) > 0) === (d0 > 0)) lo = mid; else hi = mid; }
      withCrossings.push(norm((lo + hi) / 2));
    }
  }
  withCrossings.sort((a, b) => a - b);
  const raw = withCrossings
    .filter((a, k) => k === 0 || a - withCrossings[k - 1] > 1e-9)
    .map((a) => { const r = Math.max(reach(capOutline, a), reach(pocket, a)); return [Math.cos(a) * r, Math.sin(a) * r]; });
  // Drop points within 0.01mm of the previous one. A crossing point can
  // land a couple of microns from one of the outlines' own corners, and two
  // points that close get merged by slicers (and by mesh checks), which
  // left non-manifold edges once the camo marks subdivided the surface.
  const pts = [];
  for (const p of raw) {
    const q = pts[pts.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01) pts.push(p);
  }
  if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 0.01) pts.pop();
  return new Polygon2D(pts);
}

// How far the base's own top/bottom bevel eats into its overall
// thickness. Works correctly for both a single-cell base and a joined
// multi-cap one — each cell builds its own wall from its own localOuter
// (see buildBlock), and insetCellSides() (mesh.js) only insets the sides
// explicitly known to be on the whole block's true outer boundary,
// leaving a side shared with an adjacent cell exactly where it was.
function baseTopBevelFor(settings) {
  return Math.min(settings.baseTopBevelMM, settings.baseThicknessMM * 0.15);
}
function baseBottomBevelFor(settings) {
  return Math.min(settings.baseBottomBevelMM, settings.baseThicknessMM * 0.15);
}

// Extra wall added around the OUTSIDE of a fused base, beyond the
// footprint: the keys stay the same distance apart, the base grows outward.
// Beside a pocket the outer wall is otherwise only (footprint − pocket)/2,
// 1.2mm at default sizes, about three printed lines, and where a divider
// between two pockets meets it the slicer's fill behind those lines changes
// (from wall lines to a solid block), which shows as a faint line on the
// outside at every divider. With 1.5mm extra (2.7mm in all, room for three
// lines from the outside and three around the pocket) the outside lines run
// the whole length with nothing changing right behind them. Separate
// (unfused) bases have no dividers and don't get it.
export function baseOuterExtraFor(settings) {
  return settings.joinedBase ? Math.max(0, settings.baseOuterWallExtraMM ?? 0) : 0;
}

export function pitchFor(settings) {
  return settings.joinedBase ? settings.baseFootprintMM : settings.baseFootprintMM + settings.joinGapMM;
}

// Returns {x, y} centers rather than plain numbers, since caps can now line
// up along either axis. Vertical layout puts cap 0 at the top (y=0) and
// each subsequent cap below it — the natural reading order when the whole
// thing is actually hanging from a ring at the top.
export function capCenters(count, settings) {
  const p = pitchFor(settings);
  const centers = [];
  for (let i = 0; i < count; i++) {
    centers.push(settings.verticalLayout ? { x: 0, y: -i * p } : { x: i * p, y: 0 });
  }
  return centers;
}

// `caps` is the array of cap designs (needs each one's `.shape`) — the
// recess each cap nests into is shaped to match, not just a plain square.
// The chosen Base shape's outline for a fused row of keys, or null for the
// rectangle (built by buildJoinedBlock itself), for unfused bases, or if a
// shape can't fit (see baseOutlineFor). Cached: it's checked against every
// pocket, and the preview rebuilds on every slider move.
let shapedCache = { key: null, value: null };
function shapedOutlineFor(cells, settings) {
  const shape = settings.baseShape || 'rect';
  if (!settings.joinedBase || shape === 'rect' || cells.length === 0) return null;
  const keyring = settings.keyringStyle !== 'none' ? { holeR: settings.keyringHoleMM / 2, outerR: settings.keyringOuterMM / 2 } : null;
  const key = JSON.stringify([shape, cells, settings.baseFootprintMM, settings.baseOuterWallExtraMM, settings.capWidthMM, settings.cornerRadiusMM,
    settings.verticalLayout, settings.keyringSide, keyring, settings.joinGapMM, keyClearanceFor(settings)]);
  if (shapedCache.key === key) return shapedCache.value;
  const vertical = !!settings.verticalLayout;
  const xs = cells.map((c) => c.cx), ys = cells.map((c) => c.cy);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const pos = cells.map((c) => (vertical ? c.cy - cy : c.cx - cx));
  const extra = baseOuterExtraFor(settings);
  const span = Math.max(...pos) - Math.min(...pos);
  const L0 = span / 2 + settings.baseFootprintMM / 2 + extra, A0 = settings.baseFootprintMM / 2 + extra;
  const recesses = cells.map(({ cx: x, cy: y, shape: s }) => recessOutlineFor(s, settings).translated(x, y));
  // The tag's nose goes on the keyring's end of the row (the top end of a
  // vertical row, the right end of a horizontal one, unless the keyring is
  // set to the other end).
  const tagEnd = vertical ? (settings.keyringSide === 'bottom' ? -1 : 1) : (settings.keyringSide === 'left' ? -1 : 1);
  const value = baseOutlineFor(shape, { cx, cy, vertical, pos }, L0, A0, recesses, tagEnd, keyring);
  shapedCache = { key, value };
  return value;
}

// The base's outline extent {minX, maxX, minY, maxY} (without the keyring
// loop), for laying out the export.
export function baseExtentsFor(count, settings) {
  const centers = capCenters(count, settings);
  const cells = centers.map((c) => ({ cx: c.x, cy: c.y, shape: 'square' }));
  const shaped = shapedOutlineFor(cells, settings);
  if (shaped) {
    const P = shaped.at(0).points;
    return { minX: Math.min(...P.map((p) => p[0])), maxX: Math.max(...P.map((p) => p[0])), minY: Math.min(...P.map((p) => p[1])), maxY: Math.max(...P.map((p) => p[1])) };
  }
  const half = settings.baseFootprintMM / 2 + baseOuterExtraFor(settings);
  const xs = centers.map((c) => c.x).concat(0), ys = centers.map((c) => c.y).concat(0);
  return { minX: Math.min(...xs) - half, maxX: Math.max(...xs) + half, minY: Math.min(...ys) - half, maxY: Math.max(...ys) + half };
}

// Where a keyring loop meets a shaped outline: walking out from the row's
// middle along `dir`, the outline's last crossing, and how much wall there
// is between it and the last of the `limits` outlines crossed.
function rayExit(polys, mid, dir) {
  let best = -Infinity;
  for (const P of polys) {
    for (let j = 0; j < P.length; j++) {
      const a = P[j], b = P[(j + 1) % P.length];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const den = dir[0] * ey - dir[1] * ex;
      if (Math.abs(den) < 1e-12) continue;
      const wx = a[0] - mid[0], wy = a[1] - mid[1];
      const t = (wx * ey - wy * ex) / den, s = (wx * dir[1] - wy * dir[0]) / den;
      if (t >= 0 && s >= 0 && s <= 1) best = Math.max(best, t);
    }
  }
  return best;
}

export function buildBase(caps, settings) {
  return buildBaseInternal(caps, settings, false).mesh;
}

// The base as separate parts for the 3MF: [{ mesh, name }]. A fused base
// with a keyring loop is the block and the loop; without a loop (or with
// the tag's built-in hole) the block comes as its floor slab and the rest;
// separate (unfused) bases are one part per key, plus the loop. See
// buildThreeMF for why the base needs to be more than one part.
export function buildBaseParts(caps, settings) {
  return buildBaseInternal(caps, settings, true).parts;
}

function buildBaseInternal(caps, settings, wantParts) {
  const parts = [];
  const count = caps.length;
  const centers = capCenters(count, settings);
  const footprint = settings.baseFootprintMM;
  const thickness = settings.baseThicknessMM;
  const mesh = new Mesh();

  const cells = centers.map((c, i) => ({ cx: c.x, cy: c.y, shape: caps[i]?.shape || 'square' }));

  const extra = baseOuterExtraFor(settings);
  let shaped = null;
  if (settings.joinedBase && count >= 1) {
    const pitch = pitchFor(settings);
    const spanLong = pitch * (count - 1) + footprint + 2 * extra;
    const spanShort = footprint + 2 * extra;
    const midX = (centers[0].x + centers[count - 1].x) / 2;
    const midY = (centers[0].y + centers[count - 1].y) / 2;
    // Resampled to RESAMPLE_N, same as localOuter inside buildBlock — this
    // was the actual bug behind a serious reported regression (exported
    // files losing detail entirely once sliced): outer here kept its
    // native ~36-point roundedRect structure while localOuter was
    // explicitly resampled to 64 points, and loftShell/ringFace connect
    // profiles by direct index correspondence using
    // Math.min(bottom.length, top.length) — so the wall's top edge (from
    // outer) and the top-face ring's own boundary (from localOuter) never
    // actually matched up, even at identical corner radii, because arc-
    // length resampling to a different point count places points at
    // different physical positions along the same perimeter. Confirmed
    // directly: 64 open edges tracing an entire straight side of a plain
    // single-cap base's own top face, with the bevel feature switched off
    // entirely — a base with its own top perimeter this open is exactly
    // the kind of defect a slicer's auto-repair could "fix" by filling in
    // or simplifying the whole top surface, matching the reported symptom.
    const outer = resamplePolygon(settings.verticalLayout
      ? roundedRect(spanShort, spanLong, Math.min(footprint * 0.08, 0.6)).translated(midX, midY)
      : roundedRect(spanLong, spanShort, Math.min(footprint * 0.08, 0.6)).translated(midX, midY), RESAMPLE_N);
    // A shaped base that can't be built (never seen) falls back to the
    // rectangle, and that to the per-key blocks.
    shaped = shapedOutlineFor(cells, settings);
    // Split into floor slab + the rest only when there'll be no keyring
    // loop to be the second part.
    const split = wantParts && (settings.keyringStyle === 'none' || (shaped && settings.baseShape === 'tag'));
    let block = shaped ? buildJoinedBlock(outer, cells, thickness, settings, shaped, split) : null;
    if (!block) { shaped = null; block = buildJoinedBlock(outer, cells, thickness, settings, null, split) || buildBlock(outer, cells, thickness, settings); }
    if (block instanceof Mesh) { mesh.append(block); parts.push({ mesh: block, name: 'base' }); }
    else { mesh.append(block.lower); mesh.append(block.upper); parts.push({ mesh: block.lower, name: 'base_floor' }, { mesh: block.upper, name: 'base' }); }
  } else {
    cells.forEach((cell, k) => {
      const outer = resamplePolygon(roundedRect(footprint, footprint, Math.min(footprint * 0.08, 0.6)).translated(cell.cx, cell.cy), RESAMPLE_N);
      const block = buildBlock(outer, [cell], thickness, settings);
      mesh.append(block);
      parts.push({ mesh: block, name: `base_${k + 1}` });
    });
  }

  // The tag shape has the keyring hole built in, so no loop.
  const builtInHole = shaped && settings.baseShape === 'tag';
  if (settings.keyringStyle !== 'none' && centers.length > 0 && !builtInHole) {
    const xs = centers.map((c) => c.x), ys = centers.map((c) => c.y);
    const half = footprint / 2 + extra;
    const minX = Math.min(...xs) - half, maxX = Math.max(...xs) + half;
    const minY = Math.min(...ys) - half, maxY = Math.max(...ys) + half;
    const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
    const outerR = settings.keyringOuterMM / 2;
    // How far the lug's neck can reach into the base wall without breaking
    // into a cutout. It's checked against the cutouts that exist at the
    // lug's own height: the lug is only the bottom 25% of the base, where
    // the only cutout is the switch clearance shaft (2.6mm of wall at
    // defaults). The cap recess only counts if the lug is tall enough to
    // reach its floor. This used to always check against the recess, left
    // over from when the loop was full height; since the recess is almost
    // as wide as the base, that capped the overlap at 0.9mm, which the
    // base's own 0.8mm bottom bevel cut down to about 0.1mm on the first
    // printed layers. That's why the printed lug barely held on.
    const loopHeight = keyringLoopHeight(settings);
    const { recessDepth } = baseStackFor(settings);
    const lugReachesRecess = loopHeight > thickness - recessDepth - 0.01;
    const limitingHoleSize = lugReachesRecess
      ? Math.max(settings.clearanceMM, settings.capWidthMM + recessClearance(settings))
      : settings.clearanceMM;
    const wallThickness = (footprint - limitingHoleSize) / 2 + extra;
    const safetyMargin = 0.3;
    const overlap = Math.min(3.0, Math.max(0.5, wallThickness - safetyMargin));
    // The ring sits one full outer radius beyond the base edge (just
    // touching it), so the hole keeps a full ring-wall of material between
    // it and the base; the neck bridges that gap at full width and
    // continues `overlap` into the base.
    const reach = outerR;

    let anchorX = midX, anchorY = midY, rotation = 0;
    switch (settings.keyringSide) {
      case 'right': anchorX = maxX + reach; rotation = -90; break;
      case 'left': anchorX = minX - reach; rotation = 90; break;
      case 'top': anchorY = maxY + reach; rotation = 0; break;
      case 'bottom': anchorY = minY - reach; rotation = 180; break;
    }
    let neck = reach + overlap;
    if (shaped) {
      // A shaped outline isn't at the rectangle's edge everywhere (round
      // ends reach further, the bubbles dip between keys), so the loop goes
      // where the outline actually is along its centre line, and its overlap
      // is measured against the pockets (or switch shafts) on that line.
      const dir = { right: [1, 0], left: [-1, 0], top: [0, 1], bottom: [0, -1] }[settings.keyringSide] || [0, 1];
      const mid = [midX, midY];
      const tOut = rayExit([shaped.at(0).points], mid, dir);
      const limits = lugReachesRecess
        ? cells.map(({ cx, cy, shape }) => recessOutlineFor(shape, settings).translated(cx, cy).points)
        : cells.map(({ cx, cy }) => roundedRect(settings.clearanceMM, settings.clearanceMM, 0.6).translated(cx, cy).points);
      const tHole = Math.max(0, rayExit(limits, mid, dir));
      const shapedOverlap = Math.min(3.0, Math.max(0.5, tOut - tHole - safetyMargin));
      anchorX = mid[0] + dir[0] * (tOut + reach);
      anchorY = mid[1] + dir[1] * (tOut + reach);
      neck = reach + shapedOverlap;
    }
    let lug = keyringFeature(settings, neck).rotatedZ(rotation).translated(anchorX, anchorY, 0);
    // Display piece: the loop is the normal one, blown up with the base.
    if (settings.display) lug = lug.scaled(settings.display.scale);
    mesh.append(lug);
    parts.push({ mesh: lug, name: 'keyring' });
  }

  return { mesh, parts };
}

// The switch shaft under the plate, from the floor up to the plate's
// underside, and the plate's underside itself.
//
// A switch's clips spring out under the plate, so the plate has to
// overhang the wider shaft below it. That overhang was a full ring (0.9mm
// at default sizes), which slicers print slower and with more fan, and that
// one layer showed on the outside of a printed base as a line around it
// (reported at about 7mm up; the plate's underside is at 7.9mm at default
// sizes). Now the overhang is only where clips can be: the middle 8mm of
// each side (all four, so a switch can go in any way round). Toward each
// corner the shaft's top instead slopes in to the plate hole over the last
// 1.2mm (about 37° along the sides, 45° across the corners), which prints
// without an overhang. Clips sit in the middle of a switch's side, well
// inside the 8mm.
const CLIP_HALF_MM = 4;
const SHAFT_SLOPE_MM = 1.2;
export function switchShaftTop(clearanceHole, plateHole, cx, cy, floorZ, plateZ) {
  const mesh = new Mesh();
  const C = clearanceHole.points, P = plateHole.points, n = Math.min(C.length, P.length);
  const clip = P.map(([x, y]) => {
    const dx = Math.abs(x - cx), dy = Math.abs(y - cy);
    return (dx < CLIP_HALF_MM && dy > CLIP_HALF_MM + 1) || (dy < CLIP_HALF_MM && dx > CLIP_HALF_MM + 1);
  });
  // The shaft's outline at the plate: the clearance where there's a clip,
  // the plate hole elsewhere.
  const M = new Polygon2D(C.map((c, i) => (clip[i] ? c : P[i])));
  const slope = Math.min(SHAFT_SLOPE_MM, (plateZ - floorZ) / 2);
  const zs = plateZ - slope;
  mesh.append(loftShell(clearanceHole, clearanceHole, floorZ, zs, true));
  mesh.append(loftShell(clearanceHole, M, zs, plateZ, true));
  // The plate's underside: the strip between M and the plate hole, facing
  // down, only where they differ.
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    const o0 = [M.points[i][0], M.points[i][1], plateZ], o1 = [M.points[i2][0], M.points[i2][1], plateZ];
    const p0 = [P[i][0], P[i][1], plateZ], p1 = [P[i2][0], P[i2][1], plateZ];
    if (clip[i] && clip[i2]) mesh.addQuad(o1, o0, p0, p1);
    else if (clip[i]) mesh.addTriangle(p1, o0, p0);
    else if (clip[i2]) mesh.addTriangle(o1, p0, p1);
  }
  return mesh;
}

// A joined base as ONE closed solid: a single outer wall around the whole
// row, one top face with every key's recess cut out of it, one bottom
// face, and each key's recess, plate and switch shaft inside that.
//
// It used to be one closed block per key, each pushed 0.2mm into its
// neighbour so they'd fuse (buildBlock below, still used for a single key
// and as a fallback). Slicers don't always merge overlapping blocks
// cleanly: they can print walls around each block where it meets the next
// one, and every layer's outer wall then turns inward at that seam. That
// showed on a printed base as rough patches on the outside, and darker
// bands when held up to the light, at each wall between two keys, mostly
// over the recess height where the outer wall is thinnest. One solid
// leaves nothing for the slicer to stitch together.
//
// Returns null if the top face can't be triangulated (never seen), so the
// caller falls back to the per-key blocks.
//
// Display piece (settings.display, see displayPiece.js): everything above
// is worked out at normal size, then the outline, rims, recess and
// thickness are multiplied by display.scale. The switches stay real size:
// the recess is display.recessDepth deep (just enough for the cap's 4mm of
// travel), and its floor is the plate, with one real plate hole and shaft
// for each of display.switches (offsets from the key's centre, in mm at
// the blown-up size).
function buildJoinedBlock(outer, cells, thickness, settings, shaped = null, split = false) {
  const D = settings.display || null;
  let bottomBevel = baseBottomBevelFor(settings);
  const xs = outer.points.map((p) => p[0]), ys = outer.points.map((p) => p[1]);
  const xMin = Math.min(...xs), xMax = Math.max(...xs), yMin = Math.min(...ys), yMax = Math.max(...ys);
  const recessesRaw = cells.map(({ cx, cy, shape }) => recessOutlineFor(shape, settings).translated(cx, cy));
  // The top bevel can't be wider than the wall beside the pockets (1.2mm
  // at default sizes, 0.6mm beside a heart), or a pocket would cut into the
  // bevel and the top face would be broken; it stops 0.3mm short of them.
  let wallAtTop = Infinity;
  for (const r of recessesRaw) for (const [x, y] of r.points) wallAtTop = Math.min(wallAtTop, x - xMin, xMax - x, y - yMin, yMax - y);
  // A shaped outline measures its own thinnest wall (pockets and any
  // built-in keyring hole); the bottom bevel stops short of that hole too.
  if (shaped) {
    wallAtTop = Math.min(shaped.wall, shaped.maxBevel + 0.3);
    if (shaped.holes.length) bottomBevel = Math.min(bottomBevel, Math.max(0, wallAtTop - 0.3));
  }
  let topBevel = Math.min(baseTopBevelFor(settings), Math.max(0, wallAtTop - 0.3));
  // The outer wall and its two bevel rims, as rounded rectangles with the
  // same corner points, so each rim lines up point for point with the wall.
  // (The rims are inset on every side, corners included; the corner radius
  // shrinks with the inset, down to a small minimum.)
  const W = xMax - xMin, H = yMax - yMin, mx = (xMin + xMax) / 2, my = (yMin + yMax) / 2;
  const R = Math.min(settings.baseFootprintMM * 0.08, 0.6);
  const rectAt = (inset) => roundedRect(W - 2 * inset, H - 2 * inset, Math.max(R - inset, 0.05)).translated(mx, my);
  const ccw = (poly) => (poly.signedArea < 0 ? new Polygon2D([...poly.points].reverse()) : poly);
  // Long straight sides get points every 2mm or so (the same number on the
  // wall and both rims), so the top face's triangulation always has a point
  // near each pocket to connect it to.
  const base0 = ccw(rectAt(0));
  const splits = base0.points.map((a, k) => { const b = base0.points[(k + 1) % base0.points.length]; return Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2)); });
  const densify = (poly) => new Polygon2D(poly.points.flatMap((a, k) => {
    const b = poly.points[(k + 1) % poly.points.length], n = splits[k];
    return Array.from({ length: n }, (_, j) => [a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
  }));
  // A shaped outline brings its own wall and rims (same point layout at
  // every inset; see baseShapes.js) and any through-hole (the tag's keyring
  // hole).
  let out = shaped ? shaped.at(0) : densify(base0);
  let topRim = shaped ? shaped.at(topBevel) : densify(ccw(rectAt(topBevel)));
  let bottomRim = shaped ? shaped.at(bottomBevel) : densify(ccw(rectAt(bottomBevel)));
  let throughHoles = shaped ? shaped.holes : [];
  let recesses = recessesRaw.map(ccw);
  let stack = baseStackFor(settings);
  const k = D ? D.scale : 1;
  if (D) {
    const big = (poly) => new Polygon2D(poly.points.map(([x, y]) => [x * k, y * k]));
    out = big(out); topRim = big(topRim); bottomRim = big(bottomRim);
    throughHoles = throughHoles.map(big); recesses = recesses.map(big);
    thickness *= k; topBevel *= k; bottomBevel *= k;
    // The recess floor is where the cap's rim lands at the end of its
    // travel. Each switch sits lower, in its own well (D.wellDepth), on
    // the plate at the well's bottom.
    const recessFloorZ = thickness - D.recessDepth;
    const plateTopZ = recessFloorZ - D.wellDepth;
    const plateZ = plateTopZ - settings.plateThicknessMM;
    stack = { recessFloorZ, plateTopZ, plateZ, floorZ: plateZ - settings.clearanceHeightMM };
  }
  const { recessFloorZ, plateZ, floorZ } = stack;

  const tris = triangulate(topRim.points, recesses.concat(throughHoles).map((r) => [...r.points].reverse()));
  if (!tris) return null;
  const bottomTris = throughHoles.length ? triangulate(bottomRim.points, throughHoles.map((h) => [...h.points].reverse())) : null;
  if (throughHoles.length && !bottomTris) return null;

  // split: build it as two solids that meet halfway up the solid floor
  // (below the switch shafts, so the cut is a plain flat face with nothing
  // but any keyring hole through it): the bottom slab and everything else,
  // returned as { lower, upper }. They're separate parts of one object in
  // the 3MF, so Bambu Studio's colour import can give the base a filament
  // instead of painting it (see buildThreeMF).
  const zs = floorZ / 2;
  const doSplit = split && zs > 0.1;
  // The outline at the cut: inside the bottom bevel it's between the rim
  // and the wall (same points, so it lines up with both).
  const rimAt = (z) => (z >= bottomBevel || bottomBevel <= 0.01 ? out
    : new Polygon2D(bottomRim.points.map((p, k) => [p[0] + (out.points[k][0] - p[0]) * (z / bottomBevel), p[1] + (out.points[k][1] - p[1]) * (z / bottomBevel)])));
  const cutRim = doSplit ? rimAt(zs) : null;
  let cutTris = null;
  if (doSplit) {
    cutTris = triangulate(cutRim.points, throughHoles.map((h) => [...h.points].reverse()));
    if (!cutTris) return null;
  }

  const mesh = new Mesh();
  const lower = doSplit ? new Mesh() : mesh;
  if (doSplit && zs < bottomBevel) {
    lower.append(loftShell(bottomRim, cutRim, 0, zs));
    mesh.append(loftShell(cutRim, out, zs, bottomBevel));
    mesh.append(loftShell(out, out, bottomBevel, thickness - topBevel));
  } else {
    if (bottomBevel > 0.01) lower.append(loftShell(bottomRim, out, 0, bottomBevel));
    if (doSplit) { lower.append(loftShell(out, out, bottomBevel, zs)); mesh.append(loftShell(out, out, zs, thickness - topBevel)); }
    else mesh.append(loftShell(out, out, bottomBevel, thickness - topBevel));
  }
  if (topBevel > 0.01) mesh.append(loftShell(out, topRim, thickness - topBevel, thickness));
  for (const [a, b, c] of tris) mesh.addTriangle([a[0], a[1], thickness], [b[0], b[1], thickness], [c[0], c[1], thickness]);
  if (bottomTris) {
    for (const [a, b, c] of bottomTris) lower.addTriangle([a[0], a[1], 0], [c[0], c[1], 0], [b[0], b[1], 0]);
  } else {
    const { points: bp, triangles: bt } = earClip(bottomRim);
    for (const [a, b, c] of bt) lower.addTriangle([bp[a][0], bp[a][1], 0], [bp[c][0], bp[c][1], 0], [bp[b][0], bp[b][1], 0]);
  }
  if (doSplit) {
    // the slab's top (facing up) and the upper part's bottom (facing down)
    for (const [a, b, c] of cutTris) {
      lower.addTriangle([a[0], a[1], zs], [b[0], b[1], zs], [c[0], c[1], zs]);
      mesh.addTriangle([a[0], a[1], zs], [c[0], c[1], zs], [b[0], b[1], zs]);
    }
    for (const h of throughHoles) { lower.append(loftShell(h, h, 0, zs, true)); mesh.append(loftShell(h, h, zs, thickness, true)); }
  } else {
    for (const h of throughHoles) mesh.append(loftShell(h, h, 0, thickness, true));
  }

  let failed = false;
  cells.forEach(({ cx, cy }, i) => {
    const recessOutline = recesses[i];
    // Where the switches go: the key's centre, or a display piece's five.
    const pockets = D ? D.switches.map(([sx, sy]) => [cx * k + sx, cy * k + sy]) : [[cx, cy]];
    const plateHoles = pockets.map(([px, py]) => resamplePolygon(roundedRect(settings.plateHoleMM, settings.plateHoleMM, 0.4), RESAMPLE_N).translated(px, py));
    mesh.append(loftShell(recessOutline, recessOutline, recessFloorZ, thickness, true));
    // Top of the plate: the recess floor itself, or the bottom of each
    // switch's well in a display piece.
    const plateTopZ = D ? stack.plateTopZ : recessFloorZ;
    if (!D) {
      mesh.append(ringFaceBetween(recessOutline, plateHoles[0], recessFloorZ, false, pockets[0]));
    } else {
      // The recess floor with the switch wells in it, each well's walls,
      // and the plate around the hole at its bottom.
      const wells = pockets.map(([px, py]) => resamplePolygon(roundedRect(D.wellSize, D.wellSize, 0.5), RESAMPLE_N).translated(px, py));
      const floorTris = triangulate(recessOutline.points, wells.map((h) => [...ccw(h).points].reverse()));
      if (!floorTris) { failed = true; return; }
      for (const [a, b, c] of floorTris) mesh.addTriangle([a[0], a[1], recessFloorZ], [b[0], b[1], recessFloorZ], [c[0], c[1], recessFloorZ]);
      wells.forEach((well, j) => {
        mesh.append(loftShell(well, well, plateTopZ, recessFloorZ, true));
        mesh.append(ringFaceBetween(well, plateHoles[j], plateTopZ, false, pockets[j]));
      });
    }
    pockets.forEach(([px, py], j) => {
      const plateHole = plateHoles[j];
      const clearanceHole = resamplePolygon(roundedRect(settings.clearanceMM, settings.clearanceMM, 0.6), RESAMPLE_N).translated(px, py);
      mesh.append(loftShell(plateHole, plateHole, plateZ, plateTopZ, true));
      mesh.append(switchShaftTop(clearanceHole, plateHole, px, py, floorZ, plateZ));
      const { points, triangles } = earClip(clearanceHole);
      for (const [a, b, c] of triangles) {
        mesh.addTriangle([points[a][0], points[a][1], floorZ], [points[b][0], points[b][1], floorZ], [points[c][0], points[c][1], floorZ]);
      }
    });
  });
  if (failed) return null;
  return doSplit ? { lower, upper: mesh } : mesh;
}

function buildBlock(outer, cells, thickness, settings) {
  const cellSize = settings.baseFootprintMM;
  const mesh = new Mesh();
  const topBevel = baseTopBevelFor(settings);
  const bottomBevel = baseBottomBevelFor(settings);

  cells.forEach(({ cx, cy, shape }, i) => {
    // Each cell's own square used to round all 4 of its corners
    // unconditionally, as if every cell were sized to the whole block —
    // a confirmed, real bug: the per-cell top-face ring curved at an
    // INTERNAL cell boundary (shared with an adjacent cell) where the
    // outer wall stays straight/flat, since that's not one of the whole
    // block's own true corners. That mismatch left real, unfilled gaps —
    // confirmed directly: edges shared by only 1 triangle, clustered
    // right around the curved corner region, for a joined multi-cap base
    // with the bevel feature entirely uninvolved (same defect exists at
    // zero bevel) — exactly the kind of open geometry a slicer's repair
    // pass could "fix" by simplifying away real detail, matching a
    // reported regression. Only a cell's ACTUALLY outer-facing corners
    // should round now — the two sides perpendicular to the row are
    // always outer-facing (the row is one cell wide), but a side parallel
    // to the row is outer-facing only for the first cell's leading edge
    // and the last cell's trailing edge; every other same-direction
    // boundary is shared with a neighbor and needs to stay sharp. A
    // corner only rounds when BOTH edges meeting there are outer-facing —
    // rounding it based on just one would cut into the other, which is
    // supposed to stay straight.
    const isFirst = i === 0, isLast = i === cells.length - 1;
    const r = Math.min(cellSize * 0.08, 0.6);
    // Corner order matches roundedRectPerCorner: top-right, top-left,
    // bottom-left, bottom-right.
    const cornerRadii = settings.verticalLayout
      ? [isFirst ? r : 0, isFirst ? r : 0, isLast ? r : 0, isLast ? r : 0]
      : [isLast ? r : 0, isFirst ? r : 0, isFirst ? r : 0, isLast ? r : 0];
    // Which of this cell's 4 sides are actually on the whole block's
    // outer boundary — known directly from its position in the row and
    // the layout direction, the same information cornerRadii above is
    // built from, rather than inferred geometrically from a reference
    // shape (see insetCellSides in mesh.js for why that geometric
    // approach was ambiguous exactly at a shared-boundary corner).
    const outerSides = settings.verticalLayout
      ? { left: true, right: true, top: isFirst, bottom: isLast }
      : { left: isFirst, right: isLast, top: true, bottom: true };
    // Every side that ISN'T outer-facing is shared with a neighboring
    // cell — extended slightly outward (a negative inset via
    // insetCellSides, reusing the same side-flag mechanism the bevel
    // uses) so adjacent cells genuinely overlap in volume there rather
    // than meeting at an exact, knife-edge coincident surface. This
    // directly answers a reported regression that persisted even after
    // the base's open-edge count was independently confirmed at zero: a
    // joined multi-cap base coming out with "floating regions" and its
    // own recess/cutout detail vanishing once sliced. Each cell's wall,
    // top-face ring, and bottom cap are a genuinely closed, independent
    // solid on their own (by design, for the T-junction fix that
    // eliminated the open-edge count) — meaning two adjacent cells were
    // two SEPARATE watertight solids that only touched at a zero-volume
    // shared plane, never actually fused into one continuous solid. A
    // slicer's own inside/outside test can treat that as ambiguous or
    // disconnected even though every individual edge is properly closed,
    // which a plain open-edge count can't detect at all — that failure
    // mode needs genuine overlapping volume, not just a touching surface,
    // to resolve outright. Tried first removing the coincident wall faces
    // at the shared boundary entirely instead of overlapping through it —
    // reverted: adjacent cells have different corner rounding (an end
    // cell rounds 2 outer corners, a middle one has none), so their
    // resampled point densities along the very side they're supposed to
    // share differ, and dropping edges based on per-point membership left
    // dangling, unmatched vertical edges exactly at the transition points
    // where "shared" met "outer" — confirmed directly: open-edge count
    // went UP (72 to 136), not down. Extending the shape itself sidesteps
    // that failure mode entirely, since it changes what geometry exists
    // rather than which of an already-fixed set of edges gets kept.
    const CELL_OVERLAP_MM = 0.2;
    const sharedSides = {
      left: !outerSides.left, right: !outerSides.right,
      top: !outerSides.top, bottom: !outerSides.bottom,
    };
    const extendedShape = insetCellSides(
      roundedRectPerCorner(cellSize, cellSize, cornerRadii), cellSize / 2, -CELL_OVERLAP_MM, sharedSides
    );
    const rawLocal = resamplePolygon(extendedShape, RESAMPLE_N);
    const localOuter = rawLocal.translated(cx, cy);
    const localTopRim = insetCellSides(rawLocal, cellSize / 2, topBevel, outerSides).translated(cx, cy);
    const localBottomRim = insetCellSides(rawLocal, cellSize / 2, bottomBevel, outerSides).translated(cx, cy);

    // Each cell builds its OWN complete wall (and, further below, its own
    // bottom cap) from ITS OWN localOuter/localTopRim/localBottomRim now —
    // not from a separately-generated whole-block `outer` shape the way
    // this used to. That whole-block wall was the actual, deeper cause of
    // a serious confirmed regression (exported files losing the recess,
    // legends, and switch mount entirely once sliced): its top edge came
    // from `outer` (arc-length resampled from the WHOLE block's ~84mm
    // perimeter) while the top-face ring's boundary came from `localOuter`
    // (independently resampled from just one cell's ~21mm perimeter).
    // Matching their point counts and fixing which corners round didn't
    // touch this — 288 open edges (72 per cap, all at the true top)
    // persisted unchanged through both of those fixes, confirming the
    // actual defect was vertex POSITIONS along a boundary the two shapes
    // are supposed to share exactly, not point count or corner shape:
    // arc-length-resampling two different-sized perimeters places points
    // at different physical positions even when the local geometry
    // (radius, count) matches at any given spot — a textbook T-junction,
    // two surfaces that touch without sharing vertices. Building the wall
    // and the ring from the identical polygon object removes the
    // possibility of a mismatch by construction, rather than trying to
    // make two independently-generated shapes agree after the fact.
    //
    // loftShellCellSides (not plain loftShell) specifically skips a wall
    // edge that lies entirely on a side SHARED with a neighboring cell —
    // building every cell's own full closed perimeter, unconditionally,
    // left two coincident faces (one from each neighboring cell's own
    // loop, facing opposite directions) sitting at the exact same
    // physical plane at every inter-cell boundary. That plane has solid
    // material on both sides in the finished part and should carry no
    // surface at all — leaving one in made each cell a technically-
    // separate watertight solid only touching its neighbor at a zero-
    // volume shared plane, not one genuinely fused solid, which is
    // exactly the kind of thing a slicer's own inside/outside test can
    // misread as disconnected "floating" geometry even at 0 open edges.
    //
    // That specific fix (loftShellCellSides, dropping the coincident wall
    // edges outright) was tried and reverted: adjacent cells have
    // different corner rounding (an end cell rounds 2 outer corners, a
    // middle one has none), so their resampled point densities along the
    // very side they're supposed to share differ, and dropping wall
    // quads based on per-point membership left dangling, unmatched
    // vertical edges exactly at the transition points where "shared" met
    // "outer" — confirmed directly: open-edge count went UP (72 to 136),
    // not down, since half of a dropped quad's boundary had nothing on
    // the other side to close it. The actual fix (see extendedShape,
    // sharedSides, CELL_OVERLAP_MM above) changes what geometry exists
    // instead of which of an already-built set of edges gets kept: each
    // cell's own shared sides are extended slightly outward before any of
    // its wall/ring/cap geometry is built from them, so two neighboring
    // cells now genuinely overlap in volume across a real, if tiny, band
    // — confirmed directly (one cell's corner past the true boundary in
    // one direction, its neighbor's corner past it in the other) — rather
    // than meeting at an exact, knife-edge coincident surface a slicer's
    // own inside/outside test could still treat as ambiguous. This is
    // also strictly cleaner than the plain-unconditional-loftShell
    // version it replaced: with genuinely offset (not coincident) walls,
    // the non-manifold edge count from that duplicate overlapping
    // geometry drops to 0 as well, not just the open-edge count.
    // Skipping a loft call outright when its bevel is (effectively) zero,
    // rather than calling it with a zero-height range, also avoids
    // separately-confirmed degenerate zero-area triangles that a real
    // bevel elsewhere on the same cell would otherwise leave behind.
    if (bottomBevel > 0.01) mesh.append(loftShell(localBottomRim, localOuter, 0, bottomBevel));
    mesh.append(loftShell(localOuter, localOuter, bottomBevel, thickness - topBevel));
    if (topBevel > 0.01) mesh.append(loftShell(localOuter, localTopRim, thickness - topBevel, thickness));

    const plateHole = resamplePolygon(roundedRect(settings.plateHoleMM, settings.plateHoleMM, 0.4), RESAMPLE_N).translated(cx, cy);
    const clearanceHole = resamplePolygon(roundedRect(settings.clearanceMM, settings.clearanceMM, 0.6), RESAMPLE_N).translated(cx, cy);

    // Real MX switches need genuine vertical room below the plate for the
    // lower housing to travel into before the clips can engage — this is
    // a hard, non-negotiable minimum, not a nice-to-have. It's reserved
    // FIRST (bottom-up: floor, then clearance shaft, then plate thickness),
    // and only whatever height remains at the top is available for the
    // (purely cosmetic) recess. That's backwards from an earlier version
    // of this function, which reserved the recess first and let the
    // clearance shaft take whatever was left over — that could shrink to
    // barely more than 1mm at default settings, nowhere near enough for a
    // switch to actually seat, which is exactly the bug this fixes.
    //
    // clearanceHeightMM (settings, user-adjustable) — not a hardcoded
    // constant — since real switches vary: reported directly that a fixed
    // 4.0mm was not enough for the switches actually being used, hitting
    // bottom before the clips could engage rather than leaving room for
    // them to. Raised to a more generous 5.5mm default and exposed as its
    // own slider so it can be tuned further per switch model rather than
    // needing another code change for the next switch that also doesn't
    // fit — this project has no way to know every switch's exact
    // below-plate housing depth in advance.

    // The recess a cap physically nests into — shaped to match that cap's
    // own outline (not always a plain square), a little larger than its
    // actual bottom footprint for clearance so it can be pushed in rather
    // than needing to be forced. User-adjustable (recessDepthMM), but
    // clamped to whatever's safely available above the reserved functional
    // stack below it.
    const { recessFloorZ, plateZ, floorZ } = baseStackFor(settings);
    const recessOutline = recessOutlineFor(shape, settings).translated(cx, cy);


    // Flat top outside the recess, the recess's own inward-facing wall, and
    // its floor (recess outline minus the plate hole) — all at/relative to
    // recessFloorZ rather than the true top, since the recess itself
    // occupies the top recessDepth of material. The ring's OUTER boundary
    // is localTopRim — the same polygon object the wall above ends at, so
    // there's no gap or overhang between them by construction.
    // The two rings between differently shaped outlines (the cell's square
    // top and the cap-shaped recess; the recess and the square plate hole)
    // are built with ringFaceBetween(). Point-for-point pairing folded them
    // over themselves for every cap shape, since the outlines' points don't
    // sit at matching angles.
    mesh.append(ringFaceBetween(localTopRim, recessOutline, thickness, false, [cx, cy]));
    mesh.append(loftShell(recessOutline, recessOutline, recessFloorZ, thickness, true));
    mesh.append(ringFaceBetween(recessOutline, plateHole, recessFloorZ, false, [cx, cy]));

    mesh.append(loftShell(plateHole, plateHole, plateZ, recessFloorZ, true));
    mesh.append(switchShaftTop(clearanceHole, plateHole, cx, cy, floorZ, plateZ));

    // (The shaft's walls are in switchShaftTop.) Closed floor at the reserved minimum height — see README: real
    // switches don't need a floor for retention (the plate clips do
    // that), but an open-through design lets you see straight to the
    // switch, which isn't wanted here.
    const { points, triangles } = earClip(clearanceHole);
    for (const [a, b, c] of triangles) {
      mesh.addTriangle([points[a][0], points[a][1], floorZ], [points[b][0], points[b][1], floorZ], [points[c][0], points[c][1], floorZ]);
    }

    // Bottom cap for this cell, using its own localBottomRim — the same
    // polygon object the wall's own bottom tip ends at, same reasoning as
    // the top-face ring above.
    const { points: bp, triangles: bt } = earClip(localBottomRim);
    for (const [a, b, c] of bt) {
      mesh.addTriangle([bp[a][0], bp[a][1], 0], [bp[c][0], bp[c][1], 0], [bp[b][0], bp[b][1], 0]);
    }
  });

  return mesh;
}

// The keyring loop is the bottom 25% of the base's thickness, flush with
// its bottom (the side on the print bed), so it prints without support.
export function keyringLoopHeight(settings) {
  return settings.baseThicknessMM * 0.25;
}

// The keyring lug: a flat loop plus a straight neck joining it to the base,
// built in a local frame with the loop centred on the origin and the base
// toward -Y (buildBase rotates it to face the right side). neckLength is
// the distance from the loop's centre to the neck's inner end, inside the
// base wall.
//
// The outline is a "D": a half-circle on the outer side, and a rectangle as
// wide as the loop running back into the base. Before this the loop was a
// plain ring whose circle just clipped the base's edge, so the joint was a
// thin lens-shaped sliver, and it broke there on a real print. The joint
// is now a straight line the full width of the loop.
//
// Outline and hole are sampled at the same angles from the centre, with
// the two rectangle corners included exactly, so ringFace() and
// loftShell() can pair their points one-to-one. That works because the
// "D" is star-shaped around the centre: every ray from the centre crosses
// its boundary exactly once.
export function keyringFeature(settings, neckLength) {
  const outerR = settings.keyringOuterMM / 2;
  const holeR = settings.keyringHoleMM / 2;
  const loopHeight = keyringLoopHeight(settings);
  const L = Math.max(neckLength, outerR * 0.5);

  const N = 64;
  const angles = [];
  for (let i = 0; i < N; i++) angles.push((i / N) * Math.PI * 2);
  const cornerA = Math.atan2(-L, -outerR) + Math.PI * 2; // lower-left corner
  const cornerB = Math.atan2(-L, outerR) + Math.PI * 2;  // lower-right corner
  for (const a of [cornerA, cornerB]) {
    if (!angles.some((x) => Math.abs(x - a) < 1e-6)) angles.push(a);
  }
  angles.sort((a, b) => a - b);

  const radiusAt = (a) => {
    const c = Math.cos(a), sn = Math.sin(a);
    if (sn >= 0) return outerR; // outer half: the round end of the loop
    // Base-facing half: the rectangle x in [-outerR, outerR], y in [-L, 0].
    const toSide = Math.abs(c) > 1e-9 ? outerR / Math.abs(c) : Infinity;
    const toEnd = L / Math.abs(sn);
    return Math.min(toSide, toEnd);
  };
  const outer = new Polygon2D(angles.map((a) => { const r = radiusAt(a); return [Math.cos(a) * r, Math.sin(a) * r]; }));
  const hole = new Polygon2D(angles.map((a) => [Math.cos(a) * holeR, Math.sin(a) * holeR]));

  const mesh = new Mesh();
  mesh.append(loftShell(outer, outer, 0, loopHeight));
  mesh.append(ringFace(outer, hole, loopHeight, false));
  mesh.append(ringFace(outer, hole, 0, true));
  mesh.append(loftShell(hole, hole, 0, loopHeight, true));
  return mesh;
}
