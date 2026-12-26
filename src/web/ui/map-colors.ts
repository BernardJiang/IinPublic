/**
 * The map's canvas cannot read CSS variables: the same values as `--map-*` in main.css
 * (`color-tokens.test.ts` compares them). The basemap is light by day and by night.
 */
export const MAP_COLORS = {
  me: '#7c3aed',
  place: '#4b4759',
  paper: '#ffffff',
} as const;

/** How many people are where: from the yellow of "others" to brown, never the red of an error. */
export const CROWD_COLORS = [
  0, 'rgba(255, 197, 46, 0)',
  0.2, 'rgba(255, 197, 46, 0.55)',
  0.5, 'rgba(232, 150, 18, 0.7)',
  0.8, 'rgba(184, 98, 6, 0.8)',
  1, 'rgba(112, 56, 4, 0.85)',
] as const;
