/**
 * Macro scale of the hierarchical generator (M1 section 7).
 *
 * The macro scale answers "what kind of place is this part of Snake Way" and
 * "what is reserved here". It does NOT produce geometry; it produces the
 * weights and constraints that the meso scale (`Formations.ts`) generates
 * geometry from.
 *
 * Addressing
 * ----------
 * Everything here is O(1) in the station. The route is divided into
 * fixed-length regions, so `regionIndexForStation` is a division, and a
 * region's character is a pure hash of (world seed, region index). Nothing
 * accumulates, nothing consults a neighbour, and no part of the route has to
 * be generated in order to describe another part. That is the same property
 * ADR-0002 established for chunks, applied one level up.
 *
 * Why fixed-length regions rather than variable ones
 * --------------------------------------------------
 * A variable-length partition (regions of 3,000 to 40,000 km, say) would read
 * more naturally, but mapping a station to a region would then require walking
 * the partition from zero -- 100 steps here, but the same argument at the
 * formation scale would be 50,000 steps, and at that point arbitrary-station
 * access is gone. Fixed cells with hashed *contents* give the variety without
 * the accumulation: two adjacent regions that both roll "coiled" read as one
 * long coiled region, and the boundary is invisible because formations are
 * continuous across it.
 */

import { ROUTE_LENGTH_METRES, type RouteConfig } from '../config/GameConfig.js';
import { hashUnitScalar } from '../core/Rng.js';

const PURPOSE_REGION_CHARACTER = 0x301;
const PURPOSE_REGION_ELEVATION = 0x302;

/** 10,000 km per region, so 100 regions over the full route. */
export const REGION_LENGTH_METRES = 10_000_000;
export const REGION_COUNT = ROUTE_LENGTH_METRES / REGION_LENGTH_METRES;

/**
 * How densely a region packs its road.
 *
 * This is the single macro knob that matters for M1, because it is what the
 * owner's feedback was about: "the generated pathway is too spread apart for
 * jumping between sections to matter". A region's density decides how often
 * the meso scale is allowed to emit a formation that folds the road back
 * alongside itself.
 */
export type RegionDensity = 'open' | 'mixed' | 'coiled';

export interface Region {
  readonly index: number;
  readonly startStationMetres: number;
  readonly endStationMetres: number;
  readonly density: RegionDensity;
  /**
   * Centre of this region's elevation band, metres. The road drifts within a
   * band rather than wandering without bound, so the whole route stays inside
   * a plausible vertical extent above the cloud sea.
   */
  readonly elevationCentreMetres: number;
  readonly label: string;
}

/** Region index for a station. O(1). */
export function regionIndexForStation(stationMetres: number): number {
  const clamped = Math.min(ROUTE_LENGTH_METRES, Math.max(0, stationMetres));
  return Math.min(REGION_COUNT - 1, Math.floor(clamped / REGION_LENGTH_METRES));
}

/**
 * Density mix across the route.
 *
 * Deliberately weighted toward `mixed`, with `coiled` common enough that a
 * player meets one within the first few hundred kilometres and `open` common
 * enough that long isolated stretches still exist (M1 section 9 asks for
 * both). The first region is forced `mixed` so the opening of the journey is
 * representative rather than whatever the hash happened to roll.
 */
function densityForRegion(worldSeedWord: number, regionIndex: number): RegionDensity {
  if (regionIndex === 0) {
    return 'mixed';
  }
  const unit = hashUnitScalar(worldSeedWord, regionIndex, PURPOSE_REGION_CHARACTER);
  if (unit < 0.3) {
    return 'open';
  }
  if (unit < 0.78) {
    return 'mixed';
  }
  return 'coiled';
}

export function regionForIndex(worldSeedWord: number, regionIndex: number): Region {
  const index = Math.min(REGION_COUNT - 1, Math.max(0, Math.floor(regionIndex)));
  const density = densityForRegion(worldSeedWord, index);
  const elevationUnit = hashUnitScalar(worldSeedWord, index, PURPOSE_REGION_ELEVATION);
  return {
    index,
    startStationMetres: index * REGION_LENGTH_METRES,
    endStationMetres: (index + 1) * REGION_LENGTH_METRES,
    density,
    // +/- 3 km around the nominal altitude. The cloud sea is below; the band
    // keeps the road from drifting so far that the sea stops being a horizon.
    elevationCentreMetres: (elevationUnit * 2 - 1) * 3_000,
    label: `region ${index} (${(index * REGION_LENGTH_METRES) / 1e6}..${
      ((index + 1) * REGION_LENGTH_METRES) / 1e6
    } Mm, ${density})`,
  };
}

export function regionForStation(worldSeedWord: number, stationMetres: number): Region {
  return regionForIndex(worldSeedWord, regionIndexForStation(stationMetres));
}

// ---------------------------------------------------------------------------
// The macro trunk (M1 section 3, items 1-3)
// ---------------------------------------------------------------------------

/**
 * Global heading of the route at a formation cell, radians.
 *
 * This is the mechanism that makes the route globally coherent, and it exists
 * because the first M1 build did not have one. Formations were locally valid
 * and the route still passed through itself: the manifest build found an
 * intersection between cells 150 and 257 -- 2,140 km apart along the road and
 * in the same cubic metre of space. No local template can prevent that,
 * because neither formation knows the other exists.
 *
 * The fix has two halves, and both are needed:
 *
 *  1. **Every formation turns a net zero.** Hairpins and serpentine lobes come
 *     in even counts that cancel; a sweeping curve's second sweep exactly
 *     undoes its first; a coil's turns are whole multiples of 2*pi, which is
 *     zero as a heading. So a formation changes where the road *is* without
 *     changing where it is *going*.
 *  2. **The trunk heading is a bounded, slowly-varying closed form.** Because
 *     formations are net-zero, the heading at the start of cell i is exactly
 *     `trunkHeadingRadians(i)` -- no accumulation, O(1), and bounded by
 *     construction.
 *
 * With the heading bounded to +/-0.35 rad of the trunk axis, every cell
 * advances the route monotonically along that axis, so two cells far apart in
 * route distance are necessarily far apart in space. Global self-intersection
 * stops being something to detect and becomes something the geometry cannot
 * express.
 *
 * The cost, stated honestly: the route no longer doubles back at the largest
 * scale, so the "another strand of Snake Way visible across the gap"
 * phenomenon the owner saw at the M0.2 endpoint is gone. That was reported as
 * a defect, so removing it is aligned -- but it does mean long-range visual
 * drama now has to come from the formations rather than from accidental
 * neighbours.
 */
const TRUNK_PRIMARY_AMPLITUDE_RADIANS = 0.22;
const TRUNK_SECONDARY_AMPLITUDE_RADIANS = 0.11;
/** Meander periods, in formation cells. Coprime, so the trunk never repeats. */
const TRUNK_PRIMARY_PERIOD_CELLS = 137;
const TRUNK_SECONDARY_PERIOD_CELLS = 331;

/** Total heading excursion the trunk permits, radians. */
export const TRUNK_MAX_HEADING_RADIANS =
  TRUNK_PRIMARY_AMPLITUDE_RADIANS + TRUNK_SECONDARY_AMPLITUDE_RADIANS;

export function trunkHeadingRadians(cellIndex: number): number {
  return (
    TRUNK_PRIMARY_AMPLITUDE_RADIANS *
      Math.sin((2 * Math.PI * cellIndex) / TRUNK_PRIMARY_PERIOD_CELLS) +
    TRUNK_SECONDARY_AMPLITUDE_RADIANS *
      Math.sin((2 * Math.PI * cellIndex) / TRUNK_SECONDARY_PERIOD_CELLS)
  );
}

/**
 * Net yaw a cell must turn to leave the road on the trunk heading, radians.
 *
 * Small: with a 137-cell primary period and a 0.22 rad amplitude this is at
 * most about 0.011 rad per cell, which is a 70 m arc at a 5 km radius. The
 * trunk therefore costs almost nothing in road length.
 */
export function trunkTurnForCell(cellIndex: number): number {
  return trunkHeadingRadians(cellIndex + 1) - trunkHeadingRadians(cellIndex);
}

// ---------------------------------------------------------------------------
// Landmark reservations (M1 sections 14 and 15)
// ---------------------------------------------------------------------------

/**
 * A stretch of route whose geometry is dictated rather than generated.
 *
 * Reservations exist so that handcrafted content has somewhere guaranteed to
 * go: the generator may not place a coil through the space King Kai's planet
 * will occupy, and Princess Snake's palace needs a branch point that is not
 * in the middle of a hairpin. The generator honours these by forcing the
 * formation type inside the span, which is checked by the validation pipeline.
 */
export interface Reservation {
  readonly id: 'entrance' | 'princess-snake' | 'endpoint';
  readonly startStationMetres: number;
  readonly endStationMetres: number;
  /** Why the geometry here is constrained. */
  readonly reason: string;
}

/** Length of the straight, calm opening of Snake Way. */
export const ENTRANCE_RESERVATION_LENGTH_METRES = 20_000;
/** Length of the terminating approach to King Kai's planet. */
export const ENDPOINT_RESERVATION_LENGTH_METRES = 20_000;

/**
 * Princess Snake's palace (M1 section 15).
 *
 * The brief gives approximately kilometre 400,000 and says the exact location
 * is subject to approval. 400,000 km is used literally, snapped down to a
 * formation cell boundary so the reservation occupies whole cells; the
 * snapping is why the constant is not exactly 4e8.
 */
export const PRINCESS_SNAKE_NOMINAL_STATION_METRES = 400_000_000;
export const PRINCESS_SNAKE_RESERVATION_LENGTH_METRES = 40_000;

export function reservations(): readonly Reservation[] {
  return [
    {
      id: 'entrance',
      startStationMetres: 0,
      endStationMetres: ENTRANCE_RESERVATION_LENGTH_METRES,
      reason:
        'the first 20 km must be calm and legible: it is where a new player learns to walk, run and steer, and it must not open onto a hairpin',
    },
    {
      id: 'princess-snake',
      startStationMetres: PRINCESS_SNAKE_NOMINAL_STATION_METRES,
      endStationMetres:
        PRINCESS_SNAKE_NOMINAL_STATION_METRES + PRINCESS_SNAKE_RESERVATION_LENGTH_METRES,
      reason:
        "a branch to Princess Snake's palace needs a straight, wide, level main pathway so the branch point is visible and the return lands on the same station (M1 section 15)",
    },
    {
      id: 'endpoint',
      startStationMetres: ROUTE_LENGTH_METRES - ENDPOINT_RESERVATION_LENGTH_METRES,
      endStationMetres: ROUTE_LENGTH_METRES,
      reason:
        "the final approach must terminate cleanly at the serpent's tail with clear space for King Kai's planet and for the final jump (M1 section 14)",
    },
  ];
}

/** The reservation covering a station, or null. O(1) -- there are three. */
export function reservationForStation(stationMetres: number): Reservation | null {
  for (const reservation of reservations()) {
    if (
      stationMetres >= reservation.startStationMetres &&
      stationMetres < reservation.endStationMetres
    ) {
      return reservation;
    }
  }
  return null;
}

/**
 * Minimum curve radius permitted inside a reservation, metres.
 *
 * Reserved spans are the one place the road is guaranteed gentle, so that
 * handcrafted content can attach to it without fighting the geometry.
 */
export function reservationMinimumCurveRadiusMetres(route: RouteConfig): number {
  return Math.max(2_000, route.minimumCurveRadiusMetres * 20);
}
