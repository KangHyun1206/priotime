import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main className="setup-panel" role="alert">
          <h1>화면을 불러오지 못했습니다.</h1>
          <p>
            새로고침하면 다시 시작할 수 있습니다. 저장하지 않은 입력은 복원되지
            않을 수 있습니다.
          </p>
          <button className="button" onClick={() => window.location.reload()}>
            새로고침
          </button>
        </main>
      );
    return this.props.children;
  }
}
