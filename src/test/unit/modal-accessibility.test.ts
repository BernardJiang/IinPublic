/** @jest-environment jsdom */

import { activateModalAccessibility } from '../../web/ui/modal-accessibility';

describe('modal accessibility', () => {
  beforeEach(() => {
    document.body.innerHTML = '<button id="opener">Open</button>';
  });

  it('moves focus in, traps Tab, closes on Escape, and restores the opener', () => {
    const opener = document.getElementById('opener') as HTMLButtonElement;
    opener.focus();
    const overlay = document.createElement('div');
    overlay.innerHTML = `
      <div role="dialog">
        <button id="first">First</button>
        <button id="last">Last</button>
      </div>`;
    document.body.appendChild(overlay);
    let cleanup = () => {};
    const close = jest.fn(() => {
      cleanup();
      overlay.remove();
    });
    cleanup = activateModalAccessibility(overlay, { onEscape: close, restoreFocusTo: opener });

    const first = document.getElementById('first') as HTMLButtonElement;
    const last = document.getElementById('last') as HTMLButtonElement;
    expect(document.activeElement).toBe(first);

    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(first);

    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it('puts the focus on a pressed button, unless that button keeps the cursor where it is', () => {
    document.body.innerHTML = '<textarea id="field"></textarea><button id="send">Send</button><button id="other">Other</button>';
    const [field, send, other] = ['field', 'send', 'other'].map((id) => document.getElementById(id) as HTMLElement);
    send!.addEventListener('mousedown', (event) => event.preventDefault());
    const press = (button: HTMLElement) => {
      button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      button.click();
    };
    field!.focus();
    press(send!);
    expect(document.activeElement).toBe(field);
    press(other!);
    expect(document.activeElement).toBe(other);
  });

  it('leaves the focus alone when the app clicks a button itself (UI-42)', () => {
    document.body.innerHTML = '<button id="pressed">Pressed</button><button id="tab">Contacts</button>';
    const [pressed, tab] = ['pressed', 'tab'].map((id) => document.getElementById(id) as HTMLElement);
    tab!.click();
    expect(document.activeElement).toBe(document.body);
    pressed!.addEventListener('click', () => tab!.click());
    pressed!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    pressed!.click();
    expect(document.activeElement).toBe(pressed);
  });
});
