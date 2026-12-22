import { Component } from "react";
import type { ReactNode } from "react";

interface PageBoundaryProps {
  /** Where the page is; a page that broke gets a new chance at another address. */
  at: string;
  children: ReactNode;
}

/**
 * Keeps a page that breaks while it renders to itself: the menu, the balance and the other pages go on. Without it React
 * takes the whole app off the screen.
 */
export class PageBoundary extends Component<PageBoundaryProps, { broken: boolean }> {
  override state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  override componentDidUpdate(previous: PageBoundaryProps) {
    if (this.state.broken && previous.at !== this.props.at) this.setState({ broken: false });
  }

  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <section className="card">
        <h1>This page cannot be shown</h1>
        <div role="alert" className="problem">
          <p className="problem-title">Something on this page went wrong.</p>
          <p>Load it again, or go on with another page.</p>
        </div>
        <button type="button" className="button" onClick={() => this.setState({ broken: false })}>
          Try again
        </button>
      </section>
    );
  }
}
