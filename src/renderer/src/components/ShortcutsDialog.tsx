import { Fragment, useEffect, useRef } from 'react';
import './HabitDialog.css';

/** Every shortcut, as [keys, what they do]. Keep it in step with the useShortcuts calls. */
const SHORTCUTS: { title: string; keys: [string[], string][] }[] = [
  {
    title: 'Everywhere',
    keys: [
      [['1', '2', '3', '4', '5'], 'Core, Habits, Calendar, Stats, Settings'],
      [['Ctrl K'], 'Search'],
      [['?'], 'This list'],
      [['Esc'], 'Close'],
    ],
  },
  {
    title: 'Core',
    keys: [
      [['N'], 'New habit'],
      [['←', '→'], 'Previous or next part, when one is open'],
    ],
  },
  {
    title: 'Habits',
    keys: [
      [['T', 'M', 'Y'], 'Today, Month or Year'],
      [['J', 'K'], 'Next or previous month or year'],
      [['N'], 'New habit'],
    ],
  },
  {
    title: 'Calendar',
    keys: [
      [['D', 'W', 'M'], 'Day, Week or Month'],
      [['J', 'K'], 'Next or previous'],
      [['T'], 'Today'],
      [['N'], 'New event'],
    ],
  },
];

export function ShortcutsDialog({ onClose }: { onClose(): void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => dialogRef.current?.showModal(), []);
  return (
    <dialog
      ref={dialogRef}
      className="habit-dialog"
      aria-labelledby="shortcuts-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="shortcuts-title" className="habit-dialog__title">
        Keyboard shortcuts
      </h2>
      {SHORTCUTS.map(({ title, keys }) => (
        <section key={title}>
          <h3 className="field__label">{title}</h3>
          <dl className="shortcuts">
            {keys.map(([names, does]) => (
              <Fragment key={does}>
                <dt>
                  {names.map((name) => (
                    <kbd key={name}>{name}</kbd>
                  ))}
                </dt>
                <dd>{does}</dd>
              </Fragment>
            ))}
          </dl>
        </section>
      ))}
      <div className="habit-dialog__footer">
        <div className="habit-dialog__buttons habit-dialog__buttons--end">
          <button type="button" className="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}
