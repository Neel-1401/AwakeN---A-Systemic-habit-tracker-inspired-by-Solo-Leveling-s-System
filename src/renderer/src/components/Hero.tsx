import type { CSSProperties } from 'react';
import './Hero.css';

interface HeroProps {
  date: string;
  title: string;
  /** The line on the right, e.g. "2 of 7 done today". */
  status: string;
  /** 0 to 1. Leave out for no bar. It also makes the gradient glow brighter as you finish. */
  progress?: number;
}

/** The banner on Habits and Calendar, with slowly moving colours behind it. */
export function Hero({ date, title, status, progress }: HeroProps) {
  const glow = progress === undefined ? 0.8 : 0.3 + 0.7 * progress;
  return (
    <header className="hero" style={{ '--brightness': glow } as CSSProperties}>
      <i className="hero__blob" aria-hidden="true" />
      <i className="hero__blob" aria-hidden="true" />
      <i className="hero__blob" aria-hidden="true" />
      <p>{date}</p>
      <div className="hero__row">
        <h1>{title}</h1>
        <p className="hero__status" aria-live="polite">
          {status}
        </p>
      </div>
      {progress !== undefined && (
        <div className="hero__bar">
          <div style={{ transform: `scaleX(${progress})` }} />
        </div>
      )}
    </header>
  );
}
