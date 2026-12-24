import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from './Icon';
import './SearchDialog.css';

export interface SearchItem {
  key: string;
  title: string;
  /** What it is, e.g. "Page" or "Gym habit". Searched too. */
  kind: string;
  go(): void;
}

const MAX_RESULTS = 8;

/** Ctrl+K: jump to any page, habit, event or colour profile. */
export function SearchDialog({ items, onClose }: { items: SearchItem[]; onClose(): void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(0);
  useEffect(() => dialogRef.current?.showModal(), []);

  const words = query.trim().toLowerCase();
  const found = items.filter((item) => `${item.title} ${item.kind}`.toLowerCase().includes(words)).slice(0, MAX_RESULTS);
  const index = Math.min(picked, Math.max(0, found.length - 1));

  function choose(item: SearchItem) {
    onClose();
    item.go();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const by = event.key === 'ArrowDown' ? 1 : found.length - 1;
      setPicked((index + by) % Math.max(1, found.length));
    } else if (event.key === 'Enter' && found[index]) {
      event.preventDefault();
      choose(found[index]);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="search"
      aria-label="Search"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose(); // the backdrop
      }}
    >
      <div className="search__field">
        <Icon name="search" />
        <input
          value={query}
          autoFocus
          autoComplete="off"
          placeholder="Search habits, events and pages"
          aria-label="Search"
          onChange={(event) => {
            setQuery(event.target.value);
            setPicked(0);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd>Esc</kbd>
      </div>
      <div className="search__results">
        {found.map((item, i) => (
          <button key={item.key} type="button" className={i === index ? 'is-picked' : undefined} onClick={() => choose(item)}>
            <span>{item.title}</span>
            <span className="note">{item.kind}</span>
          </button>
        ))}
        {found.length === 0 && <p className="muted">Nothing matches that.</p>}
      </div>
    </dialog>
  );
}
