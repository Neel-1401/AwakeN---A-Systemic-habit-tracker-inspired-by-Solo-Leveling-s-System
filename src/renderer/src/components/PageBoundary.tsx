import { Component, type ReactNode } from 'react';
import { EmptyState } from './EmptyState';

/** If a page breaks, shows this in its place. The top bar keeps working, and so does your data. */
export class PageBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div role="alert">
        <EmptyState
          title="This page ran into a problem"
          text="Your data is safe. Open the page again, or restart AwakeN if it keeps happening."
          action="Open it again"
          onAction={() => this.setState({ broken: false })}
        />
      </div>
    );
  }
}
