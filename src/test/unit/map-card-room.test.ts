/** @jest-environment jsdom */
import { clearSelection, markLinePanel, showSelection } from '../../web/ui/map-card-room';

describe('room for a card on the map', () => {
  it('marks the map while a card or a line panel is open, so the legend gives way', () => {
    document.body.innerHTML = '<div id="map"><details class="maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show"></details></div>';
    const container = document.getElementById('map')!;
    const credits = container.querySelector('details')!;
    const state: Parameters<typeof showSelection>[0] = { options: { container } };
    const remove = jest.fn();
    showSelection(state, { remove } as never);
    expect(container.classList.contains('map-card-open')).toBe(true);
    clearSelection(state);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(container.className).toBe('');

    expect(credits.classList.contains('maplibregl-compact-show')).toBe(true);
    markLinePanel(container, true);
    expect(container.classList.contains('map-line-open')).toBe(true);
    expect(credits.classList.contains('maplibregl-compact-show')).toBe(false);
    markLinePanel(container, false);
    expect(container.classList.contains('map-line-open')).toBe(false);
  });
});
