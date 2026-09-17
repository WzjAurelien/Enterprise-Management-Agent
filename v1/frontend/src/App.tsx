import { createHashRouter, Navigate, RouterProvider } from "react-router-dom";

import AppShell from "@/components/layout/AppShell";
import AssistantPage from "@/pages/Assistant";
import HomePage from "@/pages/Home";
import MissionsPage from "@/pages/Missions";
import MonitoringPage from "@/pages/Monitoring";

/**
 * 使用 Hash 路由：构建产物可以直接以静态文件方式打开或任意静态服务器托管，
 * 不需要为前端路由额外配置服务端 fallback。
 */
const router = createHashRouter([
  {
    path: "/",
    element: <AppShell />,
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
