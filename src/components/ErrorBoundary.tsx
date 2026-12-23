import { Component } from 'react'
import type { ReactNode } from 'react'

/**
 * The last line of defence: an error while drawing a screen used to leave the
 * whole app blank, with nothing to press. The data is on the phone and safe, so
 * this says that and offers the one thing that helps.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('[app]', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="app">
        <main className="app__main">
          <div className="empty" role="alert">
            <div className="empty__icon" aria-hidden="true">
              🍳
            </div>
            <div className="empty__title">משהו השתבש</div>
            <p className="empty__body">המנות, השבוע והרשימה שמורים. טעינה מחדש בדרך כלל פותרת את זה.</p>
            <button className="btn btn--primary" onClick={() => window.location.reload()}>
              טעינה מחדש
            </button>
          </div>
        </main>
      </div>
    )
  }
}
