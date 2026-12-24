import { useEffect, useRef } from 'react';
import { createBackdrop, type BackdropOptions } from '../lib/backdrop';

/** The moving dotted background behind every page. */
export function Backdrop(options: BackdropOptions) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const backdropRef = useRef<ReturnType<typeof createBackdrop> | null>(null);
  const { colors, dark, moving, level } = options;

  useEffect(() => {
    const backdrop = createBackdrop(canvasRef.current!, options);
    backdropRef.current = backdrop;
    return backdrop.destroy;
  }, []); // drawn by lib/backdrop.ts; the effect below passes on every later change

  useEffect(() => backdropRef.current?.set({ colors, dark, moving, level }), [colors, dark, moving, level]);

  return <canvas ref={canvasRef} className="backdrop" aria-hidden="true" />;
}
