import { Component, Suspense, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  resetKey?: string;
  loading?: ReactNode;
  assistant?: boolean;
}

interface State {
  failed: boolean;
  resetKey?: string;
}

// Suspense handles pending imports. A rejected import or a render error must
// stay local to that view so the rest of the workspace is still usable.
export class ViewBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps({ resetKey }: Props, state: State) {
    // Keying the whole route tree would also discard working inbox drafts
    // when moving between the list and a conversation in browser history.
    return resetKey === state.resetKey ? null : { failed: false, resetKey };
  }

  render() {
    const { assistant, children, loading } = this.props;
    if (!this.state.failed) {
      return loading === undefined ? children : <Suspense fallback={loading}>{children}</Suspense>;
    }
    // React.lazy caches rejections. Reload the requested URL on demand, never
    // automatically on hover or while someone is editing a different panel.
    return (
      <div role="alert" className={assistant ? 'dx-assistant-error' : 'dx-view-error'}>
        <strong>{assistant ? 'Asistente no disponible' : 'No pudimos abrir esta vista.'}</strong>
        <button type="button" onClick={() => window.location.reload()}>Recargar página</button>
      </div>
    );
  }
}
