import { useRef } from 'react';
import { render } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useFlipAnimation } from './useFlipAnimation';

interface MockAnimRecord {
  el: HTMLElement;
  dx: number;
  dy: number;
  playState: AnimationPlayState;
  cancel: ReturnType<typeof vi.fn>;
  onfinish: ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null;
  oncancel: ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null;
}

const ROW_HEIGHT = 36;

/**
 * Harness that simulates real Chromium FLIP physics:
 * - Each row's resting top is `index * ROW_HEIGHT`.
 * - While a row has an active (uncancelled, unfinished) WAAPI animation starting at `translate(dx, dy)`,
 *   `getBoundingClientRect()` returns `restingTop + activeOffsetY` (matching how browsers include
 *   active CSS transforms in `getBoundingClientRect()`).
 */
function setupMockFlipDom(container: HTMLElement) {
  const animRecords: MockAnimRecord[] = [];
  const activeTransformY = new WeakMap<HTMLElement, number>();
  const activeAnimByEl = new WeakMap<HTMLElement, MockAnimRecord>();

  vi.spyOn(container, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        left: 0,
        top: 100,
        right: 300,
        bottom: 500,
        width: 300,
        height: 400,
        x: 0,
        y: 100,
        toJSON: () => ({})
      }) as DOMRect
  );

  const attachRowMocks = () => {
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-flip-id]'));
    rows.forEach((row) => {
      if ((row as unknown as { __flipMocked?: boolean }).__flipMocked) return;
      (row as unknown as { __flipMocked?: boolean }).__flipMocked = true;

      vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => {
        const siblings = Array.from(container.querySelectorAll<HTMLElement>('[data-flip-id]'));
        const idx = siblings.indexOf(row);
        const restingTop = 100 + Math.max(0, idx) * ROW_HEIGHT;
        const offsetY = activeTransformY.get(row) ?? 0;
        return {
          left: 0,
          top: restingTop + offsetY,
          right: 300,
          bottom: restingTop + offsetY + ROW_HEIGHT,
          width: 300,
          height: ROW_HEIGHT,
          x: 0,
          y: restingTop + offsetY,
          toJSON: () => ({})
        } as DOMRect;
      });

      row.animate = vi.fn((keyframes: Keyframe[] | PropertyIndexedKeyframes | null) => {
        const first = Array.isArray(keyframes) ? keyframes[0] : null;
        const transformStr = typeof first?.transform === 'string' ? first.transform : '';
        const match = transformStr.match(/translate\((-?\d+(?:\.\d+)?)px,\s*(-?\d+(?:\.\d+)?)px\)/);
        const dx = match ? Number(match[1]) : 0;
        const dy = match ? Number(match[2]) : 0;

        activeTransformY.set(row, dy);

        const rec: MockAnimRecord = {
          el: row,
          dx,
          dy,
          playState: 'running',
          onfinish: null,
          oncancel: null,
          cancel: vi.fn()
        };

        rec.cancel.mockImplementation(() => {
          rec.playState = 'idle';
          if (activeAnimByEl.get(row) === rec) {
            activeTransformY.delete(row);
            activeAnimByEl.delete(row);
          }
          rec.oncancel?.call(rec as unknown as Animation, {} as AnimationPlaybackEvent);
        });

        activeAnimByEl.set(row, rec);
        animRecords.push(rec);
        return rec as unknown as Animation;
      });
    });
  };

  const finishAllAnimations = () => {
    animRecords.forEach((rec) => {
      if (rec.playState === 'running') {
        rec.playState = 'finished';
        if (activeAnimByEl.get(rec.el) === rec) {
          activeTransformY.delete(rec.el);
          activeAnimByEl.delete(rec.el);
        }
        rec.onfinish?.call(rec as unknown as Animation, {} as AnimationPlaybackEvent);
      }
    });
  };

  const setAnimationProgress = (fraction: number) => {
    animRecords.forEach((rec) => {
      if (rec.playState === 'running' && activeAnimByEl.get(rec.el) === rec) {
        activeTransformY.set(rec.el, rec.dy * (1 - fraction));
      }
    });
  };

  return { animRecords, attachRowMocks, finishAllAnimations, setAnimationProgress };
}

function FlipListHarness({ items, resetKey }: { items: string[]; resetKey?: string }) {
  const listRef = useRef<HTMLDivElement>(null);
  const signature = items.join(',');
  useFlipAnimation(listRef, signature, resetKey);

  return (
    <div ref={listRef} data-testid="flip-list">
      {items.map((id) => (
        <div key={id} data-flip-id={id} data-testid={`row-${id}`}>
          {id}
        </div>
      ))}
    </div>
  );
}

describe('useFlipAnimation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('cancels active animations and avoids overshoot or drift across rapid A -> B -> A updates', () => {
    const { rerender, getByTestId } = render(
      <FlipListHarness items={['H', 'K', 'T', 'A']} resetKey="home" />
    );
    const container = getByTestId('flip-list');
    const mock = setupMockFlipDom(container);
    mock.attachRowMocks();

    // Re-baseline via resetKey so initial resting positions are captured from our mocked rects
    rerender(<FlipListHarness items={['H', 'K', 'T', 'A']} resetKey="home:init" />);
    mock.attachRowMocks();
    expect(mock.animRecords).toHaveLength(0);

    // 1. Rapid insert of a transient row X at index 0 (shifts H, K, T, A down by +36px -> dy = -36px)
    rerender(<FlipListHarness items={['X', 'H', 'K', 'T', 'A']} resetKey="home:init" />);
    mock.attachRowMocks();

    const firstPassH = mock.animRecords.filter((r) => r.el.dataset.flipId === 'H');
    expect(firstPassH).toHaveLength(1);
    expect(firstPassH[0].dy).toBe(-ROW_HEIGHT);

    // 2. Immediately remove X (at t=0 while -36px transform is still active) -> back to [H, K, T, A]
    const prevCount = mock.animRecords.length;
    rerender(<FlipListHarness items={['H', 'K', 'T', 'A']} resetKey="home:init" />);

    // Previous in-flight animations must have been cancelled
    expect(firstPassH[0].cancel).toHaveBeenCalledTimes(1);

    // Because H was visually still at 0 and its resting layout returned to 0, no overshoot (+72px) animation should run
    const secondPassAnims = mock.animRecords.slice(prevCount);
    expect(secondPassAnims).toHaveLength(0);

    // 3. Subsequent normal update after animations settle must NOT suffer accumulated drift
    mock.finishAllAnimations();
    const beforeThirdPass = mock.animRecords.length;
    rerender(<FlipListHarness items={['K', 'H', 'T', 'A']} resetKey="home:init" />);

    const thirdPassAnims = mock.animRecords.slice(beforeThirdPass);
    const hMove = thirdPassAnims.find((r) => r.el.dataset.flipId === 'H');
    const kMove = thirdPassAnims.find((r) => r.el.dataset.flipId === 'K');
    const tMove = thirdPassAnims.find((r) => r.el.dataset.flipId === 'T');
    expect(hMove?.dy).toBe(-ROW_HEIGHT);
    expect(kMove?.dy).toBe(ROW_HEIGHT);
    expect(tMove).toBeUndefined();
  });

  it('continues smoothly from mid-flight visual position when interrupted halfway', () => {
    const { rerender, getByTestId } = render(
      <FlipListHarness items={['H', 'K']} resetKey="s1" />
    );
    const container = getByTestId('flip-list');
    const mock = setupMockFlipDom(container);
    mock.attachRowMocks();

    rerender(<FlipListHarness items={['H', 'K']} resetKey="s2" />);
    mock.attachRowMocks();

    // Move H down 1 row (0 -> 36): starts animate(-36 -> 0)
    rerender(<FlipListHarness items={['X', 'H', 'K']} resetKey="s2" />);
    mock.attachRowMocks();

    // Advance animation 50% (H is visually at 18px, transform offset is -18px)
    mock.setAnimationProgress(0.5);

    // Move H down another row (36 -> 72) while still mid-flight
    const beforeInterrupt = mock.animRecords.length;
    rerender(<FlipListHarness items={['Y', 'X', 'H', 'K']} resetKey="s2" />);
    mock.attachRowMocks();

    const interruptH = mock.animRecords
      .slice(beforeInterrupt)
      .find((r) => r.el.dataset.flipId === 'H');
    // H was visually at 18px and now rests at 72px -> delta must be 18 - 72 = -54px
    expect(interruptH?.dy).toBe(-54);
  });

  it('cancels active animations and skips animating when resetKey changes', () => {
    const { rerender, getByTestId } = render(
      <FlipListHarness items={['H', 'K']} resetKey="home:compact:0" />
    );
    const container = getByTestId('flip-list');
    const mock = setupMockFlipDom(container);
    mock.attachRowMocks();

    rerender(<FlipListHarness items={['H', 'K']} resetKey="home:compact:ready" />);
    mock.attachRowMocks();

    // Trigger an animation
    rerender(<FlipListHarness items={['K', 'H']} resetKey="home:compact:ready" />);
    const runningCount = mock.animRecords.length;
    expect(runningCount).toBe(2);

    // Switch space / density via resetKey while animations are running
    rerender(<FlipListHarness items={['H', 'K']} resetKey="work:relaxed:0" />);

    expect(mock.animRecords[0].cancel).toHaveBeenCalledTimes(1);
    expect(mock.animRecords[1].cancel).toHaveBeenCalledTimes(1);
    expect(mock.animRecords).toHaveLength(runningCount);
  });

  it('does not poison stored positions when elements are temporarily zero-sized (hidden)', () => {
    const { rerender, getByTestId } = render(
      <FlipListHarness items={['A', 'B']} resetKey="s1" />
    );
    const container = getByTestId('flip-list');
    const mock = setupMockFlipDom(container);
    mock.attachRowMocks();

    // Render while hidden (0x0 rects) on a new item C
    const rowB = getByTestId('row-B');
    const bSpy = vi.spyOn(rowB, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect);

    rerender(<FlipListHarness items={['A', 'B']} resetKey="s2" />);

    // Restore normal layout size for B on subsequent update -> B should NOT animate from (0, 0)
    bSpy.mockImplementation(() => ({
      left: 0,
      top: 100 + ROW_HEIGHT,
      right: 300,
      bottom: 100 + ROW_HEIGHT * 2,
      width: 300,
      height: ROW_HEIGHT,
      x: 0,
      y: 100 + ROW_HEIGHT,
      toJSON: () => ({})
    } as DOMRect));

    rerender(<FlipListHarness items={['A', 'B', 'C']} resetKey="s2" />);
    mock.attachRowMocks();

    const bAnims = mock.animRecords.filter((r) => r.el.dataset.flipId === 'B');
    expect(bAnims).toHaveLength(0);
  });

  it('accounts for container scrollTop and skips stale animations after container width resize', () => {
    const { rerender, getByTestId } = render(
      <FlipListHarness items={['A', 'B', 'C']} resetKey="scroll:init" />
    );
    const container = getByTestId('flip-list');
    const mock = setupMockFlipDom(container);
    mock.attachRowMocks();

    let scrollOffset = 0;
    let containerWidth = 300;
    Object.defineProperty(container, 'scrollTop', {
      configurable: true,
      get: () => scrollOffset
    });

    vi.spyOn(container, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          left: 0,
          top: 100,
          right: containerWidth,
          bottom: 500,
          width: containerWidth,
          height: 400,
          x: 0,
          y: 100,
          toJSON: () => ({})
        }) as DOMRect
    );

    ['A', 'B', 'C'].forEach((id) => {
      const row = getByTestId(`row-${id}`);
      vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => {
        const siblings = Array.from(container.querySelectorAll<HTMLElement>('[data-flip-id]'));
        const idx = siblings.indexOf(row);
        const top = 100 + idx * ROW_HEIGHT - scrollOffset;
        return {
          left: 0,
          top,
          right: containerWidth,
          bottom: top + ROW_HEIGHT,
          width: containerWidth,
          height: ROW_HEIGHT,
          x: 0,
          y: top,
          toJSON: () => ({})
        } as DOMRect;
      });
    });

    rerender(<FlipListHarness items={['A', 'B', 'C']} resetKey="scroll:ready" />);
    expect(mock.animRecords).toHaveLength(0);

    // Scroll container down by 80px and swap B <-> C: A did not move in content space, so A must NOT animate!
    scrollOffset = 80;
    rerender(<FlipListHarness items={['A', 'C', 'B']} resetKey="scroll:ready" />);
    expect(mock.animRecords.find((r) => r.el.dataset.flipId === 'A')).toBeUndefined();
    expect(mock.animRecords.find((r) => r.el.dataset.flipId === 'B')?.dy).toBe(-ROW_HEIGHT);
    expect(mock.animRecords.find((r) => r.el.dataset.flipId === 'C')?.dy).toBe(ROW_HEIGHT);

    mock.finishAllAnimations();

    // Resize container width (300 -> 420) and reorder -> skips stale width jump and re-baselines cleanly
    const countBeforeResize = mock.animRecords.length;
    containerWidth = 420;
    rerender(<FlipListHarness items={['C', 'A', 'B']} resetKey="scroll:ready" />);
    expect(mock.animRecords).toHaveLength(countBeforeResize);
  });

  it('renders a non-interactive exit ghost and smoothly contracts container height when a tab row is deleted', () => {
    const { rerender, getByTestId } = render(
      <FlipListHarness items={['A', 'B', 'C']} resetKey="del:init" />
    );
    const container = getByTestId('flip-list');
    const mock = setupMockFlipDom(container);
    mock.attachRowMocks();

    let currentRowCount = 3;
    vi.spyOn(container, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          left: 0,
          top: 100,
          right: 300,
          bottom: 100 + currentRowCount * ROW_HEIGHT,
          width: 300,
          height: currentRowCount * ROW_HEIGHT,
          x: 0,
          y: 100,
          toJSON: () => ({})
        }) as DOMRect
    );

    const containerHeightKeyframes: Keyframe[][] = [];
    container.animate = vi.fn((keyframes: Keyframe[] | PropertyIndexedKeyframes | null) => {
      if (Array.isArray(keyframes)) {
        containerHeightKeyframes.push(keyframes);
      }
      return {
        playState: 'running',
        cancel: vi.fn(),
        onfinish: null,
        oncancel: null
      } as unknown as Animation;
    });

    const ghostCtrl: { finish?: () => void } = {};
    const origProtoAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(() => {
      const anim = {
        playState: 'running',
        cancel: vi.fn(),
        onfinish: null as (() => void) | null,
        oncancel: null as (() => void) | null
      };
      ghostCtrl.finish = () => anim.onfinish?.();
      return anim as unknown as Animation;
    });

    try {
      rerender(<FlipListHarness items={['A', 'B', 'C']} resetKey="del:ready" />);
      mock.attachRowMocks();

      // Delete middle row B -> container shrinks from 108px to 72px
      currentRowCount = 2;
      rerender(<FlipListHarness items={['A', 'C']} resetKey="del:ready" />);

      // Exit ghost for B is mounted with pointer-events: none and aria-hidden
      const ghost = container.querySelector('[data-flip-exit-ghost="true"]') as HTMLElement | null;
      expect(ghost).not.toBeNull();
      expect(ghost?.textContent).toBe('B');
      expect(ghost?.getAttribute('aria-hidden')).toBe('true');
      expect(ghost?.style.pointerEvents).toBe('none');
      expect(ghost?.style.top).toBe(`${ROW_HEIGHT}px`);

      // Row C translates smoothly upward from +36px -> 0
      expect(mock.animRecords.find((r) => r.el.dataset.flipId === 'C')?.dy).toBe(ROW_HEIGHT);

      // Container contracts smoothly from 108px -> 72px so sections below glide instead of snapping
      expect(containerHeightKeyframes).toHaveLength(1);
      expect(containerHeightKeyframes[0][0].height).toBe(`${3 * ROW_HEIGHT}px`);
      expect(containerHeightKeyframes[0][1].height).toBe(`${2 * ROW_HEIGHT}px`);

      // Completing exit animation removes ghost cleanly
      ghostCtrl.finish?.();
      expect(container.querySelector('[data-flip-exit-ghost="true"]')).toBeNull();
    } finally {
      HTMLElement.prototype.animate = origProtoAnimate;
    }
  });

  it('restores clamped ancestor scrollTop during height contraction and keeps animating across 5px scrollbar width toggles', () => {
    function ScrollableFlipHarness({ items, resetKey }: { items: string[]; resetKey?: string }) {
      const listRef = useRef<HTMLDivElement>(null);
      useFlipAnimation(listRef, items.join(','), resetKey);
      return (
        <div className="overflow-y-auto" data-testid="scroll-parent">
          <div ref={listRef} data-testid="flip-list">
            {items.map((id) => (
              <div key={id} data-flip-id={id} data-testid={`row-${id}`}>
                {id}
              </div>
            ))}
          </div>
        </div>
      );
    }

    const { rerender, getByTestId } = render(
      <ScrollableFlipHarness items={['A', 'B', 'C', 'D']} resetKey="sb:init" />
    );
    const scrollParent = getByTestId('scroll-parent');
    const container = getByTestId('flip-list');
    const mock = setupMockFlipDom(container);
    mock.attachRowMocks();

    let currentRowCount = 4;
    let currentWidth = 295; // with 5px scrollbar
    let simulatedScrollTop = 120;

    Object.defineProperty(scrollParent, 'scrollTop', {
      configurable: true,
      get: () => simulatedScrollTop,
      set: (val: number) => {
        simulatedScrollTop = val;
      }
    });
    Object.defineProperty(container, 'clientLeft', { configurable: true, value: 1 });
    Object.defineProperty(container, 'clientTop', { configurable: true, value: 1 });

    vi.spyOn(container, 'getBoundingClientRect').mockImplementation(() => {
      // Simulate Chromium clamping scrollTop synchronously during layout when content shrinks at bottom
      if (currentRowCount === 3 && simulatedScrollTop === 120) {
        simulatedScrollTop = 120 - ROW_HEIGHT;
      }
      return {
        left: 0,
        top: 100,
        right: currentWidth,
        bottom: 100 + currentRowCount * ROW_HEIGHT,
        width: currentWidth,
        height: currentRowCount * ROW_HEIGHT,
        x: 0,
        y: 100,
        toJSON: () => ({})
      } as DOMRect;
    });

    container.animate = vi.fn(
      () =>
        ({
          playState: 'running',
          cancel: vi.fn(),
          onfinish: null,
          oncancel: null
        }) as unknown as Animation
    );

    const origProtoAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(
      () =>
        ({
          playState: 'running',
          cancel: vi.fn(),
          onfinish: null,
          oncancel: null
        }) as unknown as Animation
    );

    try {
      rerender(<ScrollableFlipHarness items={['A', 'B', 'C', 'D']} resetKey="sb:ready" />);
      mock.attachRowMocks();
      scrollParent.dispatchEvent(new Event('scroll'));

      // Delete row C AND simulate 5px scrollbar disappearing (295px -> 300px)
      currentRowCount = 3;
      currentWidth = 300;
      rerender(<ScrollableFlipHarness items={['A', 'B', 'D']} resetKey="sb:ready" />);

      // 1. 5px scrollbar width shift must NOT skip FLIP animation on row D
      const dAnim = mock.animRecords.find((r) => r.el.dataset.flipId === 'D');
      expect(dAnim).toBeDefined();
      expect(dAnim?.dy).toBe(ROW_HEIGHT);
      expect(dAnim?.dx).toBe(0);

      // 2. Exit ghost subtracts container clientLeft/clientTop (1px border) so frame 0 has 0px shift
      const ghost = container.querySelector('[data-flip-exit-ghost="true"]') as HTMLElement | null;
      expect(ghost).not.toBeNull();
      expect(ghost?.style.top).toBe(`${2 * ROW_HEIGHT - 1}px`);
      expect(ghost?.style.left).toBe('-1px');

      // 3. Clamped scrollTop (84) was restored back to 120 once container.animate locked startHeight
      expect(scrollParent.scrollTop).toBe(120);
    } finally {
      HTMLElement.prototype.animate = origProtoAnimate;
    }
  });

  it('refreshes resting snapshots via ResizeObserver when non-signature layout height changes while idle', () => {
    let resizeCb = null as (() => void) | null;
    const origRO = globalThis.ResizeObserver;
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor(cb: () => void) {
        resizeCb = cb;
      }
      observe() {}
      disconnect() {}
    };

    try {
      const { rerender, getByTestId } = render(
        <FlipListHarness items={['A', 'B', 'C']} resetKey="ro:init" />
      );
      const container = getByTestId('flip-list');
      const mock = setupMockFlipDom(container);
      mock.attachRowMocks();

      let extraTopBannerHeight = 0;
      vi.spyOn(container, 'getBoundingClientRect').mockImplementation(
        () =>
          ({
            left: 0,
            top: 100,
            right: 300,
            bottom: 100 + extraTopBannerHeight + 3 * ROW_HEIGHT,
            width: 300,
            height: extraTopBannerHeight + 3 * ROW_HEIGHT,
            x: 0,
            y: 100,
            toJSON: () => ({})
          }) as DOMRect
      );
      ['A', 'B', 'C'].forEach((id) => {
        const row = getByTestId(`row-${id}`);
        vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => {
          const siblings = Array.from(container.querySelectorAll<HTMLElement>('[data-flip-id]'));
          const idx = siblings.indexOf(row);
          const top = 100 + extraTopBannerHeight + Math.max(0, idx) * ROW_HEIGHT;
          return {
            left: 0,
            top,
            right: 300,
            bottom: top + ROW_HEIGHT,
            width: 300,
            height: ROW_HEIGHT,
            x: 0,
            y: top,
            toJSON: () => ({})
          } as DOMRect;
        });
      });

      rerender(<FlipListHarness items={['A', 'B', 'C']} resetKey="ro:ready" />);

      // Simulate an inline "+ New Folder" form opening above A (+40px) without changing orderSignature
      extraTopBannerHeight = 40;
      resizeCb?.();

      // Now delete B: A stayed at 40px (must NOT jump from stale 0px!), and C glides from 40+72 -> 40+36 (dy = +36)
      rerender(<FlipListHarness items={['A', 'C']} resetKey="ro:ready" />);
      expect(mock.animRecords.find((r) => r.el.dataset.flipId === 'A')).toBeUndefined();
      expect(mock.animRecords.find((r) => r.el.dataset.flipId === 'C')?.dy).toBe(ROW_HEIGHT);
    } finally {
      (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = origRO;
    }
  });
});
