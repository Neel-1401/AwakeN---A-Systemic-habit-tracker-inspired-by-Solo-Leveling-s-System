import { useEffect } from 'react';

const PANES = '.card, .page-bar, .habit-dialog';

/** Tells the glass card under the pointer where its soft light should fall (--gx, --gy, --gl). */
export function useGlassLight(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let lit: HTMLElement | null = null;
    let frame = 0;
    let latest: PointerEvent | null = null;

    function move() {
      frame = 0;
      const target = latest?.target instanceof Element ? latest.target.closest<HTMLElement>(PANES) : null;
      if (lit && lit !== target) lit.style.setProperty('--gl', '0');
      lit = target;
      if (!target || !latest) return;
      const box = target.getBoundingClientRect();
      target.style.setProperty('--gx', `${Math.round(latest.clientX - box.left)}px`);
      target.style.setProperty('--gy', `${Math.round(latest.clientY - box.top)}px`);
      target.style.setProperty('--gl', '1');
    }
    function onPointerMove(event: PointerEvent) {
      if (event.pointerType === 'touch') return;
      latest = event;
      frame ||= requestAnimationFrame(move);
    }

    document.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointermove', onPointerMove);
      lit?.style.setProperty('--gl', '0');
    };
  }, [enabled]);
}
