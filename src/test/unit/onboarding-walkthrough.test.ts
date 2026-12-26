/** @jest-environment jsdom */

import fs from 'fs';
import path from 'path';
import { showWalkthroughDialog } from '../../web/ui/onboarding-walkthrough';

const text = (_key: string, fallback?: string): string => fallback ?? _key;

describe('onboarding walkthrough', () => {
  beforeEach(() => {
    document.body.innerHTML = '<button id="opener">Open</button>';
    document.getElementById('opener')?.focus();
  });

  it('opens with the digital-you promise and simple slide navigation', () => {
    showWalkthroughDialog({ text, onClose: jest.fn() });

    expect(document.querySelector('[data-testid="walkthrough-step-0"]')?.textContent)
      .toContain('Build your digital you');
    expect(document.querySelector('[data-testid="walkthrough-tagline"]')?.textContent)
      .toBe('Ask once. Answer once. Never repeat yourself.');
    expect(document.querySelector('[data-testid="walkthrough-step-0"]')?.textContent)
      .toContain('shares your questions with people nearby');
    expect(document.querySelector('[data-testid="walkthrough-step-0"]')?.textContent)
      .toContain('uses your approved replies to answer repeat questions');
    expect(document.querySelector('[data-testid="walkthrough-step-0"]')?.textContent)
      .toContain('Introvert? Shy? Let your digital you talk for you.');
    expect(document.querySelector('[data-testid="walkthrough-step-0"]')?.textContent)
      .toContain('Talk at light speed: with hundreds of people, on hundreds of topics, at once.');
    expect(document.querySelector('[data-testid="walkthrough-skip-btn"]')).toBeNull();
    expect(document.querySelector('[data-testid="walkthrough-back-btn"]')).toBeNull();

    document.querySelector<HTMLButtonElement>('[data-testid="walkthrough-next-btn"]')?.click();

    expect(document.querySelector('[data-testid="walkthrough-step-1"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="walkthrough-step-1"]')?.textContent)
      .toContain('Anyone up for tennis this weekend?');
    expect(document.querySelector('[data-testid="walkthrough-step-1"]')?.textContent)
      .toContain('Open Places to see who is nearby.');
    expect(document.querySelector('[data-testid="walkthrough-back-btn"]')).not.toBeNull();
  });

  it('follows navigation order and explains matching and follow-up questions', () => {
    showWalkthroughDialog({ text, onClose: jest.fn() });

    document.querySelector<HTMLButtonElement>('[data-testid="walkthrough-dot-2"]')?.click();
    expect(document.querySelector('[data-testid="walkthrough-step-2"]')?.textContent)
      .toContain('find each other in Contacts and start a one-to-one chat');

    document.querySelector<HTMLButtonElement>('[data-testid="walkthrough-next-btn"]')?.click();
    const talksSlide = document.querySelector('[data-testid="walkthrough-step-3"]');
    expect(talksSlide?.textContent).toContain('Talks');
    expect(talksSlide?.textContent).toContain('Build a mini-app in your own words.');
    expect(talksSlide?.textContent).toContain('If someone says yes, ask which day works.');
  });

  it('uses the close icon as the only early exit and restores focus', () => {
    const onClose = jest.fn();
    showWalkthroughDialog({ text, onClose });

    document.querySelector<HTMLButtonElement>('[data-testid="walkthrough-close-btn"]')?.click();

    expect(document.getElementById('walkthrough-modal')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(document.getElementById('opener'));
  });
});

describe('walkthrough decorative animation (OPEN-39)', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../web/styles/main.css'), 'utf8');

  it('never loops the orbit animation forever', () => {
    const rule = css.match(/\.walkthrough-orbit\s*\{[^}]*\}/)?.[0] || '';
    expect(rule).toMatch(/animation:\s*walkthrough-float[^;]*;/);
    expect(rule).not.toMatch(/infinite/);
  });

  it('turns the animation off under prefers-reduced-motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\.walkthrough-orbit[^}]*animation:\s*none/);
  });
});
