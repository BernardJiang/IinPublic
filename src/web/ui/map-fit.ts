/**
 * How far to zoom so that everyone fits around me (owner 2026-12-25): I stand in the middle, the
 * smallest area that holds all of them is on the screen. Plain Web Mercator, no map needed.
 */
type Point = { latitude: number; longitude: number };

/** MapLibre draws the whole world 512 px wide at zoom 0. */
const WORLD_PX = 512;

const mercatorX = (longitude: number): number => longitude / 360;
const mercatorY = (latitude: number): number => {
  const radians = Math.max(-85, Math.min(85, latitude)) * Math.PI / 180;
  return Math.log(Math.tan(Math.PI / 4 + radians / 2)) / (2 * Math.PI);
};

/** The highest zoom at which every point is on the screen, `margin` px or more from its edge; undefined when nothing limits it. */
export function zoomAround(middle: Point, points: ReadonlyArray<Point>, size: { width: number; height: number }, margin: number): number | undefined {
  const halfWidth = Math.max(1, size.width / 2 - margin);
  const halfHeight = Math.max(1, size.height / 2 - margin);
  let scale = Infinity;
  for (const point of points) {
    const aside = Math.abs(mercatorX(point.longitude) - mercatorX(middle.longitude)) % 1;
    // The other way round the world when that is shorter.
    const dx = Math.min(aside, 1 - aside) * WORLD_PX;
    const dy = Math.abs(mercatorY(point.latitude) - mercatorY(middle.latitude)) * WORLD_PX;
    if (dx > 0) scale = Math.min(scale, halfWidth / dx);
    if (dy > 0) scale = Math.min(scale, halfHeight / dy);
  }
  return Number.isFinite(scale) ? Math.max(0, Math.log2(scale)) : undefined;
}

/** Room kept free around someone at the edge of the screen: their icon stays whole. */
const PERSON_MARGIN = 40;
const CLOSEST_ZOOM = 17;

/**
 * The view around me: my own square takes about 2/3 of the screen (owner 2026-12-12), and it is
 * zoomed out as far as the people outside that square need. People inside it stand on its border.
 */
export function zoomForMeAndPeople(
  me: Point,
  square: { west: number; south: number; east: number; north: number } | undefined,
  people: ReadonlyArray<Point>,
  size: { width: number; height: number },
  /** When neither a square nor anyone elsewhere says how close to look. */
  otherwise: number,
): number {
  const side = Math.min(size.width, size.height);
  const zooms: Array<number | undefined> = [];
  let outside = people;
  if (square) {
    const corners = [
      { latitude: square.north, longitude: square.west }, { latitude: square.south, longitude: square.east },
    ];
    const middle = { latitude: (square.north + square.south) / 2, longitude: (square.west + square.east) / 2 };
    zooms.push(zoomAround(middle, corners, size, Math.max(8, side / 6)));
    // Near an edge of my square: further out, until the whole of it fits around me.
    zooms.push(zoomAround(me, corners, size, Math.max(8, side / 20)));
    outside = people.filter((point) => point.latitude < square.south || point.latitude > square.north
      || point.longitude < square.west || point.longitude > square.east);
  }
  zooms.push(zoomAround(me, outside, size, PERSON_MARGIN));
  const known = zooms.filter((zoom): zoom is number => zoom !== undefined);
  return Math.min(CLOSEST_ZOOM, known.length ? Math.min(...known) : otherwise);
}
