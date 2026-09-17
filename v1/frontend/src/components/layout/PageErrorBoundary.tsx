import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * 页面级错误边界。
 *
 * 为什么需要：React 在渲染期抛错时会卸载整棵子树，而本项目路由只有 errorElement
 * （它只捕获 loader/action 的错误），渲染期异常会直接表现为"整页空白"。
 * 有了它，任何页面异常都会显示可读原因与重试入口，而不是让人对着白屏猜。
 */
export class PageErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 保留控制台可见性，便于开发期定位
    console.error("[PageErrorBoundary]", error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    // 切换路由时自动清除错误，避免卡在错误页
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <section className="mx-auto max-w-2xl py-10">
        <div className="panel p-6">
          <h1 className="text-lg font-semibold text-ink">这个页面渲染出错了</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            数据或组件抛出异常，为避免显示不完整的信息，这里停住了。
            可以重试，或切换到其他页面后再回来。
          </p>
          <pre className="mt-4 max-h-40 overflow-auto whitespace-pre-wrap rounded-xl bg-surface-sunken px-4 py-3 font-mono text-xs leading-relaxed text-signal-danger">
            {error.message}
          </pre>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              onClick={() => window.location.reload()}
            >
              重新加载
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => this.setState({ error: null })}
            >
              仅重试本页
            </button>
          </div>
        </div>
      </section>
    );
  }
}
