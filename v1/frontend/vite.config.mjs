import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

/**
 * 说明：这里刻意使用 .mjs 而不是 .ts。
 * Vite 会用 esbuild 先把 .ts 配置打包成临时文件再加载，这会在部分受限环境
 * （禁止子进程管道）下直接失败；.mjs 由 Node 原生加载，不依赖 esbuild 服务。
 *
 * 开发/预览服务器把 /api 与 /health 代理到本机 FastAPI（127.0.0.1:8000），
 * 浏览器因此不跨域。后端未启动时前端自动进入内置演示数据通道。
 */
const backendTarget = process.env.VITE_DEV_API_TARGET ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: backendTarget, changeOrigin: true },
      "/health": { target: backendTarget, changeOrigin: true },
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    proxy: {
      "/api": { target: backendTarget, changeOrigin: true },
      "/health": { target: backendTarget, changeOrigin: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ["three", "@react-three/fiber", "@react-three/drei"],
          motion: ["framer-motion"],
        },
      },
    },
  },
});
