import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { progressFor } from '../../../../core/progress';
import { ErrorBanner } from '../ErrorBanner';
import { RemindersPanel } from '../RemindersPanel';
import { StatsPage } from '../StatsPage';

const noop = () => {};

describe('empty states and errors', () => {
  it('Stats without habits offers to add one instead of drawing empty charts', () => {
    const html = renderToStaticMarkup(
      <StatsPage
        items={[]}
        progress={progressFor([], 'week', '2026-12-25', 1)}
        range="week"
        onRangeChange={noop}
        summary=""
        today="2026-12-25"
        weekStartsOn={1}
        notify={noop}
        onAddHabit={noop}
      />,
    );
    expect(html).toContain('No stats yet');
    expect(html).toContain('Add a habit</button>');
    expect(html).not.toContain('stat-card');
  });

  it('the reminders panel says how to get one', () => {
    expect(renderToStaticMarkup(<RemindersPanel reminders={[]} habits={new Map()} />)).toContain('Give a habit a reminder time');
  });

  it('an error is announced, with only the buttons that apply', () => {
    const retry = renderToStaticMarkup(<ErrorBanner message="Not loaded" onRetry={noop} />);
    expect(retry).toContain('role="alert"');
    expect(retry).toContain('Try again');
    expect(retry).not.toContain('Dismiss');
    expect(renderToStaticMarkup(<ErrorBanner message="Not saved" onDismiss={noop} />)).toContain('Dismiss');
  });
});
