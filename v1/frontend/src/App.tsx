import { lazy, Suspense } from "react";
import {
  createHashRouter,
  isRouteErrorResponse,
  Navigate,
  RouterProvider,
  useLocation,
  useRouteError,
} from "react-router-dom";

import AppShell from "@/components/layout/AppShell";

/**
 * 路由级代码分割：首包只含外壳与当前页面。
 *
 * 为什么必要：四个页面原本打进同一个 ~350KB 主包，客户打开看板也要先下载
 * 助手页（1200 行）、巡查页与系统能力页的代码。懒加载后各页按需拉取。
 */
const HomePage = lazy(() => import("@/pages/Home"));
const AssistantPage = lazy(() => import("@/pages/Assistant"));
const MonitoringPage = lazy(() => import("@/pages/Monitoring"));
const CapabilitiesPage = lazy(() => import("@/pages/Capabilities"));

/** 分片加载中的占位：与页面结构一致，避免布局跳动 */
function PageFallback() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="border-b border-line pb-7">
        <div className="h-7 w-56 rounded-lg bg-canvas-alt" />
        <div className="mt-3 h-4 w-full max-w-2xl rounded bg-canvas-alt" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((key) => (
          <div key={key} className="panel h-32 p-5">
            <div className="h-3 w-16 rounded bg-canvas-alt" />
            <div className="mt-4 h-7 w-14 rounded bg-canvas-alt" />
          </div>
        ))}
      </div>
      <div className="panel h-64" />
    </div>
  );
}

function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : "页面数据或组件出现异常。";

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-5 text-ink">
      <section className="w-full max-w-lg border-y border-line py-8">
        <h1 className="text-xl font-semibold text-ink">页面加载失败</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">{message}</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-primary px-4 py-2 text-sm"
            onClick={() => window.location.reload()}
          >
            重新加载
          </button>
          <a className="btn-ghost px-4 py-2 text-sm" href="#/">
            返回经营看板
          </a>
        </div>
      </section>
    </main>
  );
}

function LegacyMissionsRedirect() {
  const location = useLocation();
  return (
    <Navigate
      to={{ pathname: "/assistant", search: location.search }}
      replace
    />
  );
}

/**
 * 使用 Hash 路由：构建产物可以直接以静态文件方式打开或任意静态服务器托管，
 * 不需要为前端路由额外配置服务端 fallback。
 */
const router = createHashRouter([
  {
    path: "/",
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        index: true,
        element: (
          <Suspense fallback={<PageFallback />}>
            <HomePage />
          </Suspense>
        ),
      },
      {
        path: "assistant",
        element: (
          <Suspense fallback={<PageFallback />}>
            <AssistantPage />
          </Suspense>
        ),
      },
      // 任务中心已收敛进经营助手（左侧「任务」分栏），旧链接重定向过去
      { path: "missions", element: <LegacyMissionsRedirect /> },
      {
        path: "monitoring",
        element: (
          <Suspense fallback={<PageFallback />}>
            <MonitoringPage />
          </Suspense>
        ),
      },
      {
        path: "capabilities",
        element: (
          <Suspense fallback={<PageFallback />}>
            <CapabilitiesPage />
          </Suspense>
        ),
      },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
