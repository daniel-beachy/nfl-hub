import { Component, Suspense, type ReactNode } from "react";
import { Notice } from "./primitives.tsx";

/**
 * Around the page of the area that is open. Its code comes when it is first needed; if that
 * file does not arrive (no connection, or a newer version of the site has replaced it), the
 * frame stays and says what to do. `area` is the part of the address it belongs to: going to
 * another area tries again.
 */
export class PageBoundary extends Component<{ area: string; children: ReactNode }, { failed: string | null }> {
  override state: { failed: string | null } = { failed: null };
  static getDerivedStateFromProps(props: { area: string }, state: { failed: string | null }) {
    return state.failed !== null && state.failed !== "" && state.failed !== props.area ? { failed: null } : null;
  }
  override componentDidCatch() {
    this.setState({ failed: this.props.area });
  }
  static getDerivedStateFromError() {
    return { failed: "" };
  }
  override render() {
    if (this.state.failed !== null) {
      return (
        <Notice tone="bad" title="This page could not be loaded">
          Check your connection, then <button type="button" onClick={() => window.location.reload()}>reload the page</button>.
        </Notice>
      );
    }
    return <Suspense fallback={<div style={{ minHeight: "100dvh" }}><Notice title="Loading…" /></div>}>{this.props.children}</Suspense>;
  }
}
