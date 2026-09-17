import {
  createHashRouter,
  isRouteErrorResponse,
  Navigate,
  RouterProvider,
  useRouteError,
} from "react-router-dom";

import AppShell from "@/components/layout/AppShell";
import AssistantPage from "@/pages/Assistant";
import HomePage from "@/pages/Home";
import MissionsPage from "@/pages/Missions";
import MonitoringPage from "@/pages/Monitoring";

function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : "页面数据或组件出现异常。";

  return (
    <main className="flex min-h-screen items-center justify-center bg-ink-950 px-5 text-mist-100">
      <section className="w-full max-w-lg border-y border-white/[0.08] py-8">
        <h1 className="text-xl font-semibold text-mist-50">页面加载失败</h1>
        <p className="mt-3 text-sm leading-relaxed text-mist-300">{message}</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" className="btn-primary px-4 py-2 text-sm" onClick={() => window.location.reload()}>
            重新加载
          </button>
          <a className="btn-ghost px-4 py-2 text-sm" href="#/">
            返回经营驾驶舱
          </a>
        </div>
      </section>
    </main>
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
      { index: true, element: <HomePage /> },
      { path: "assistant", element: <AssistantPage /> },
      { path: "missions", element: <MissionsPage /> },
      { path: "monitoring", element: <MonitoringPage /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
