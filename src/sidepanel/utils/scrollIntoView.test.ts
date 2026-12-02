import { describe, it, expect, vi, afterEach } from 'vitest';
import { scrollElementIntoContainerView } from './scrollIntoView';

function makeRect(top: number, height: number): DOMRect {
  return {
    top,
    bottom: top + height,
    left: 0,
    right: 260,
    width: 260,
    height,
    x: 0,
    y: top,
    toJSON: () => ({})
  } as DOMRect;
}

describe('scrollElementIntoContainerView', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('returns false for null or already-visible elements without scrolling', () => {
    expect(scrollElementIntoContainerView(null)).toBe(false);

    const container = document.createElement('div');
    container.className = 'overflow-y-auto';
    const row = document.createElement('div');
    container.appendChild(row);
    document.body.appendChild(container);

    const scrollToSpy = vi.fn();
    container.scrollTo = scrollToSpy;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(makeRect(100, 400));
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(makeRect(140, 32));

    expect(scrollElementIntoContainerView(row)).toBe(false);
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('scrolls clipped elements into view with margin and snaps via 140ms fallback if smooth scroll stalls', () => {
    vi.useFakeTimers();

    const container = document.createElement('div');
    container.className = 'overflow-y-auto';
    Object.defineProperty(container, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 300, configurable: true });
    container.scrollTop = 50;

    const row = document.createElement('div');
    container.appendChild(row);
    document.body.appendChild(container);

    const scrollToSpy = vi.fn();
    container.scrollTo = scrollToSpy;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(makeRect(100, 300)); // bottom = 400
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(makeRect(420, 30)); // bottom = 450

    expect(scrollElementIntoContainerView(row, { margin: 12, behavior: 'smooth' })).toBe(true);
    // targetTop = 50 + (450 - 400 + 12) = 112
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 112, behavior: 'smooth' });

    // Simulate backgrounded sidepanel where smooth scrollTo did not advance scrollTop
    vi.advanceTimersByTime(150);
    expect(container.scrollTop).toBe(112);
  });

  it('cancels stale 140ms fallback timer when switching to an already-visible row on the same container', () => {
    vi.useFakeTimers();

    const container = document.createElement('div');
    container.className = 'overflow-y-auto';
    Object.defineProperty(container, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 300, configurable: true });
    container.scrollTop = 0;

    const offscreenRow = document.createElement('div');
    const visibleRow = document.createElement('div');
    container.appendChild(offscreenRow);
    container.appendChild(visibleRow);
    document.body.appendChild(container);

    container.scrollTo = vi.fn();
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(makeRect(0, 300));
    vi.spyOn(offscreenRow, 'getBoundingClientRect').mockReturnValue(makeRect(500, 32));
    vi.spyOn(visibleRow, 'getBoundingClientRect').mockReturnValue(makeRect(40, 32));

    // 1. Initiate smooth scroll toward offscreenRow (arms 140ms fallback timer)
    expect(scrollElementIntoContainerView(offscreenRow)).toBe(true);

    // 2. Immediately reveal visibleRow before 140ms elapses
    vi.advanceTimersByTime(30);
    expect(scrollElementIntoContainerView(visibleRow)).toBe(false);

    // 3. Earlier timer must NOT yank scrollTop down to offscreenRow
    vi.advanceTimersByTime(150);
    expect(container.scrollTop).toBe(0);
  });

  it('aligns oversized elements to top margin instead of scrolling their top edge off-screen', () => {
    const container = document.createElement('div');
    container.className = 'overflow-y-auto';
    Object.defineProperty(container, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 200, configurable: true });
    container.scrollTop = 100;

    const tallRow = document.createElement('div');
    container.appendChild(tallRow);
    document.body.appendChild(container);

    const scrollToSpy = vi.fn();
    container.scrollTo = scrollToSpy;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(makeRect(100, 200));
    // Row is 260px tall (> 200 - 24), starting at y=180
    vi.spyOn(tallRow, 'getBoundingClientRect').mockReturnValue(makeRect(180, 260));

    expect(scrollElementIntoContainerView(tallRow, { margin: 12, behavior: 'auto' })).toBe(true);
    // Aligns top to container.top + 12 => delta = 180 - 100 - 12 = 68 => targetTop = 168
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 168, behavior: 'auto' });

    // Once top-aligned at y=112, subsequent call is a no-op
    scrollToSpy.mockClear();
    vi.spyOn(tallRow, 'getBoundingClientRect').mockReturnValue(makeRect(112, 260));
    expect(scrollElementIntoContainerView(tallRow, { margin: 12, behavior: 'auto' })).toBe(false);
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('falls back to element.scrollIntoView in zero-rect environments', () => {
    const row = document.createElement('div');
    document.body.appendChild(row);
    const nativeSpy = vi.fn();
    row.scrollIntoView = nativeSpy;

    expect(scrollElementIntoContainerView(row, { behavior: 'instant' as ScrollBehavior })).toBe(
      true
    );
    expect(nativeSpy).toHaveBeenCalledWith({ behavior: 'instant', block: 'nearest' });
  });
});
