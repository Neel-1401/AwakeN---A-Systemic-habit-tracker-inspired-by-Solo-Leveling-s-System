import { Icon, type IconName } from './Icon';

interface EmptyStateProps {
  title: string;
  text: string;
  /** The button's label. */
  action: string;
  icon?: IconName;
  onAction(): void;
}

/** A card for a page with nothing to show: what's missing, and the button that fixes it. */
export function EmptyState({ title, text, action, icon, onAction }: EmptyStateProps) {
  return (
    <div className="card fade-in" style={{ padding: 'var(--space-7) var(--space-5)', textAlign: 'center' }}>
      <h2 style={{ fontSize: '16px', fontWeight: 500 }}>{title}</h2>
      <p className="muted" style={{ maxWidth: '40ch', margin: '10px auto' }}>
        {text}
      </p>
      <button type="button" className="button button--primary" onClick={onAction}>
        {icon && <Icon name={icon} />}
        {action}
      </button>
    </div>
  );
}
