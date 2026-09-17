/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // 米白底：canvas 为页面底色，surface 为卡片底色（比底色更白，形成层次）
        canvas: "#F7F5F1",
        "canvas-alt": "#F1EFEB",
        surface: "#FFFFFF",
        "surface-sunken": "#FBFAF8",
        // 文字：ink 为主，muted 为次要，faint 为标签与说明
        ink: "#1C1A17",
        "ink-soft": "#3A3631",
        muted: "#6B6560",
        faint: "#A8A29B",
        // 分隔线：line 常规，line-strong 强调
        line: "#E7E3DB",
        "line-strong": "#D6D1C7",
        // 唯一重色：降低饱和度的焙烤橙
        accent: "#C2703A",
        "accent-soft": "#F5EBE2",
        "accent-line": "#E6CDB8",
        "accent-deep": "#9C5729",
        // 语义色：同样降饱和，避免刺眼
        "signal-ok": "#3F7D57",
        "signal-ok-soft": "#E8F1EB",
        "signal-info": "#3E6B94",
        "signal-info-soft": "#E9EFF5",
        "signal-warn": "#A9791F",
        "signal-warn-soft": "#F7F0E2",
        "signal-risk": "#B4602F",
        "signal-risk-soft": "#F8ECE3",
        "signal-danger": "#A6413A",
        "signal-danger-soft": "#F7E9E7",
      },
      fontFamily: {
        sans: [
          "Inter",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "PingFang SC",
          "Hiragino Sans GB",
          "Microsoft YaHei",
          "Source Han Sans SC",
          "Noto Sans SC",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "SFMono-Regular",
          "Menlo",
          "Consolas",
          "Liberation Mono",
          "monospace",
        ],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.04em" }],
      },
      letterSpacing: {
        tightest: "-0.02em",
      },
      borderRadius: {
        xl: "0.75rem",
        "2xl": "1rem",
      },
      transitionTimingFunction: {
        silk: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
      keyframes: {
        // 只保留一处克制的进场，删除呼吸/扫描/脉冲/漂移等装饰动效
        "fade-rise": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "fade-rise": "fade-rise 0.4s cubic-bezier(0.22, 1, 0.36, 1) both",
      },
    },
  },
  plugins: [],
};
