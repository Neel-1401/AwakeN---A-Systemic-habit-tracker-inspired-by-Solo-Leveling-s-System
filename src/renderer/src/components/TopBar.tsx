import type { CSSProperties } from 'react';
import { Icon, type IconName } from './Icon';
import './TopBar.css';

export type Page = 'core' | 'habits' | 'calendar' | 'stats' | 'settings';

const PAGES = [
  { page: 'core', label: 'Core', icon: 'core', filled: 'coreFilled' },
  { page: 'habits', label: 'Habits', icon: 'habits', filled: 'habitsFilled' },
  { page: 'calendar', label: 'Calendar', icon: 'calendar', filled: 'calendarFilled' },
  { page: 'stats', label: 'Stats', icon: 'stats', filled: 'statsFilled' },
  { page: 'settings', label: 'Settings', icon: 'settings', filled: 'settingsFilled' },
] as const satisfies readonly { page: Page; label: string; icon: IconName; filled: IconName }[];

interface TopBarProps {
  page: Page;
  onNavigate(page: Page): void;
  /** Reminders still to do today, for the dot on the bell. */
  waiting: number;
  openPanel: 'colours' | 'reminders' | null;
  onSearch(): void;
  onTogglePanel(panel: 'colours' | 'reminders'): void;
}

/** Separate floating buttons with the nav in the middle. On phones it all moves to the bottom. */
export function TopBar({ page, onNavigate, waiting, openPanel, onSearch, onTogglePanel }: TopBarProps) {
  return (
    <header className="topbar">
      <button type="button" className="topbar__brand" aria-label="AwakeN, go to Core" onClick={() => onNavigate('core')}>
        Awake<span>N</span>
      </button>

      <nav className="nav" aria-label="Main" style={{ '--on': PAGES.findIndex((p) => p.page === page) } as CSSProperties}>
        {PAGES.map((item, i) => (
          <button
            key={item.page}
            type="button"
            className="nav__item"
            aria-keyshortcuts={String(i + 1)}
            aria-current={page === item.page ? 'page' : undefined}
            onClick={() => onNavigate(item.page)}
          >
            <Icon name={item.icon} />
            {item.label}
          </button>
        ))}
        {/* The same labels in the highlight's colours. CSS shows only the slice over the current
            page, so the highlight slides and the words change colour as it passes. */}
        <span className="nav__mask" aria-hidden="true">
          {PAGES.map((item) => (
            <span key={item.page} className="nav__item">
              <Icon name={item.filled} />
              {item.label}
            </span>
          ))}
        </span>
      </nav>

      <div className="topbar__actions">
        <button type="button" className="topbar__button" aria-label="Search" title="Search (Ctrl K)" onClick={onSearch}>
          <Icon name="search" />
        </button>
        <button
          type="button"
          className="topbar__button"
          aria-label="Colours"
          title="Colours"
          aria-expanded={openPanel === 'colours'}
          onClick={() => onTogglePanel('colours')}
        >
          <Icon name="palette" />
        </button>
        <button
          type="button"
          className="topbar__button"
          aria-label={`Reminders, ${waiting} waiting`}
          title="Reminders"
          aria-expanded={openPanel === 'reminders'}
          onClick={() => onTogglePanel('reminders')}
        >
          <Icon name="bell" />
          {waiting > 0 && <i className="topbar__dot" />}
        </button>
        <button type="button" className="topbar__avatar" aria-label="Settings" onClick={() => onNavigate('settings')}>
          N
        </button>
      </div>
    </header>
  );
}
