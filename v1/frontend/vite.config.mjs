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
    target: "es2020",
    cssCodeSplit: true,
    reportCompressedSize: true,
    rollupOptions: {
      output: {
        /**
         * 把框架代码单独分包：
         * - 与业务代码分离后，改业务不会让框架包失效，浏览器缓存命中率更高；
         * - 首屏可与页面分片并行下载。
         * 不 manualChunks 拆 lucide 图标：它是一个大的统一入口，
         * 单独拆出来反而会形成一个更大的分片。
         */
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
              return "react";
            }
            if (id.includes("react-router")) {
              return "router";
            }
            return "vendor";
          }
          return undefined;
        },
      },
    },
  },
});
