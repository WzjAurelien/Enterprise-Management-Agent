import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { probeBackend } from "@/api/channel";
import { resetDemoData, switchChannel } from "@/api/client";
import { useChannel } from "@/hooks/useChannel";
import { EASE } from "@/components/ui/Motion";

const NAV = [
  {
    to: "/",
    label: "经营驾驶舱",
    en: "Cockpit",
    hint: "任务状态、异常与模型用量",
  },
  {
    to: "/assistant",
    label: "经营助手",
    en: "Assistant",
    hint: "异步问答、时间线与证据链",
  },
  {
    to: "/missions",
    label: "任务中心",
    en: "Missions",
    hint: "任务游标分页与结果复验",
  },
  {
    to: "/monitoring",
    label: "巡查与用量",
    en: "Monitoring",
    hint: "增量巡查、指纹去重与成本",
  },
];

export default function AppShell() {
  const location = useLocation();
  const channel = useChannel();
  const [navOpen, setNavOpen] = useState(false);
  const [showChannelHelp, setShowChannelHelp] = useState(false);

  useEffect(() => {
    void probeBackend();
  }, []);

  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname]);

  return (
    <div className="relative flex min-h-screen bg-ink-950">
      <BackdropVeil />

      {/* 侧边导航 */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[15.5rem] flex-col border-r border-white/[0.06] bg-ink-950/80 backdrop-blur-xl lg:flex">
        <Brand />
        <nav className="flex-1 space-y-1 px-3 py-4">
          {NAV.map((item) => (
            <NavItem key={item.to} {...item} />
          ))}
        </nav>
        <ChannelFooter channel={channel} onOpenHelp={() => setShowChannelHelp(true)} />
      </aside>

      {/* 移动端顶栏 */}
      <div className="fixed inset-x-0 top-0 z-40 flex items-center justify-between border-b border-white/[0.06] bg-ink-950/85 px-4 py-3 backdrop-blur-xl lg:hidden">
        <Brand compact />
        <button
          type="button"
          onClick={() => setNavOpen((value) => !value)}
          className="btn-ghost px-3 py-1.5 text-xs"
          aria-label="切换导航"
        >
          {navOpen ? "收起" : "菜单"}
        </button>
      </div>

      <AnimatePresence>
        {navOpen ? (
          <motion.nav
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.32, ease: EASE }}
            className="fixed inset-x-0 top-[3.25rem] z-30 space-y-1 border-b border-white/[0.06] bg-ink-950/95 px-4 py-4 backdrop-blur-xl lg:hidden"
          >
            {NAV.map((item) => (
              <NavItem key={item.to} {...item} />
            ))}
            <div className="pt-2">
              <ChannelFooter channel={channel} onOpenHelp={() => setShowChannelHelp(true)} />
            </div>
          </motion.nav>
        ) : null}
      </AnimatePresence>

      <main className="relative z-10 min-h-screen w-full lg:pl-[15.5rem]">
        <div className="pt-14 lg:pt-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.42, ease: EASE }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <AnimatePresence>
        {showChannelHelp ? (
          <ChannelDialog channel={channel} onClose={() => setShowChannelHelp(false)} />
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function BackdropVeil() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
      <div className="absolute inset-0 bg-[radial-gradient(120%_80%_at_50%_-10%,rgba(245,158,11,0.055),transparent_60%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(90%_60%_at_100%_100%,rgba(96,165,250,0.04),transparent_55%)]" />
    </div>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`flex items-center gap-3 ${compact ? "" : "border-b border-white/[0.06] px-5 py-5"}`}
    >
      <span className="relative flex h-8 w-8 items-center justify-center rounded-xl border border-amber-core/30 bg-amber-core/10">
        <span className="absolute inset-0 animate-breathe rounded-xl bg-amber-core/10" />
        <span className="relative h-2.5 w-2.5 rounded-[3px] bg-amber-glow" />
      </span>
      <span className="leading-tight">
        <span className="block text-sm font-semibold tracking-tight text-mist-50">
          麦序食品
        </span>
        <span className="block font-mono text-[10px] uppercase tracking-[0.16em] text-mist-300/70">
          Operations Agent
        </span>
      </span>
    </div>
  );
}

function NavItem({
  to,
  label,
  en,
  hint,
}: {
  to: string;
  label: string;
  en: string;
  hint: string;
}) {
  return (
    <NavLink
      to={to}
      end={to === "/"}
      className={({ isActive }) =>
        `group relative block rounded-xl px-3.5 py-3 transition-all duration-300 ease-silk ${
          isActive
            ? "bg-white/[0.055] text-mist-50"
            : "text-mist-200/80 hover:bg-white/[0.03] hover:text-mist-50"
        }`
      }
    >
      {({ isActive }) => (
        <>
          {isActive ? (
            <motion.span
              layoutId="nav-active"
              className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-amber-core"
              transition={{ duration: 0.4, ease: EASE }}
            />
          ) : null}
          <span className="block pl-1 text-sm font-medium">{label}</span>
          <span className="mt-0.5 block pl-1 font-mono text-[10px] uppercase tracking-[0.14em] text-mist-300/60">
            {en}
          </span>
          <span className="mt-1 block pl-1 text-[11px] leading-snug text-mist-300/0 transition-colors duration-300 group-hover:text-mist-300/70">
            {hint}
          </span>
        </>
      )}
    </NavLink>
  );
}

function ChannelFooter({
  channel,
  onOpenHelp,
}: {
  channel: ReturnType<typeof useChannel>;
  onOpenHelp: () => void;
}) {
  const tone =
    channel.channel === "real"
      ? "text-signal-ok"
      : channel.channel === "mock"
        ? "text-amber-glow"
        : "text-mist-300";
  const dot =
    channel.channel === "real"
      ? "bg-signal-ok"
      : channel.channel === "mock"
        ? "bg-amber-core"
        : "bg-mist-300/60";
  const label =
    channel.channel === "real"
      ? "真实后端"
      : channel.channel === "mock"
        ? "演示数据"
        : "探测中";

  return (
    <div className="border-t border-white/[0.06] px-4 py-4">
      <button
        type="button"
        onClick={onOpenHelp}
        className="w-full rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5 text-left transition-all duration-300 ease-silk hover:border-white/[0.14] hover:bg-white/[0.05]"
      >
        <span className="flex items-center gap-2">
          <span className={`h-1.5 w-1.5 rounded-full ${dot} ${channel.channel === "checking" ? "animate-breathe" : ""}`} />
          <span className={`font-mono text-2xs uppercase tracking-[0.16em] ${tone}`}>{label}</span>
        </span>
        <span className="mt-1.5 block text-[11px] leading-snug text-mist-300/75">
          {channel.detail}
        </span>
      </button>
    </div>
  );
}

function ChannelDialog({
  channel,
  onClose,
}: {
  channel: ReturnType<typeof useChannel>;
  onClose: () => void;
}) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.24 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/70 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.99 }}
        transition={{ duration: 0.34, ease: EASE }}
        className="panel w-full max-w-lg p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="label mb-2">Data Channel</div>
        <h3 className="text-lg font-semibold tracking-tight text-mist-50">数据来源</h3>
        <p className="mt-2 text-sm leading-relaxed text-mist-300">
          前端默认探测 <span className="num text-mist-100">/health</span>：后端与 MySQL 可用时读取真实接口，
          否则自动切换到与接口契约一致的演示数据，保证演示不中断。当前状态：
          <span className="ml-1 text-mist-100">{channel.detail}</span>
        </p>

        <div className="mt-5 space-y-2">
          <ChannelOption
            active={channel.channel === "real" && channel.origin === "auto"}
            title="自动（推荐）"
            desc="优先真实后端，不可用时回退演示数据"
            onClick={() => {
              switchChannel(null);
              onClose();
            }}
          />
          <ChannelOption
            active={channel.channel === "real" && channel.origin === "manual"}
            title="强制真实后端"
            desc="需要 FastAPI 与 MySQL 已启动，否则页面会显示请求错误"
            onClick={() => {
              switchChannel("real");
              onClose();
            }}
          />
          <ChannelOption
            active={channel.channel === "mock" && channel.origin === "manual"}
            title="强制演示数据"
            desc="离线演示与截图时使用，内容与接口结构一致"
            onClick={() => {
              switchChannel("mock");
              onClose();
            }}
          />
        </div>

        <div className="mt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              resetDemoData();
              window.location.reload();
            }}
            className="font-mono text-2xs uppercase tracking-[0.14em] text-mist-300 transition-colors duration-300 hover:text-signal-risk"
            title="清空本地演示任务与会话，恢复到初始演示状态"
          >
            重置演示数据
          </button>
          <button type="button" onClick={onClose} className="btn-ghost">
            关闭
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

function ChannelOption({
  active,
  title,
  desc,
  onClick,
}: {
  active: boolean;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full rounded-xl border px-4 py-3 text-left transition-all duration-300 ease-silk ${
        active
          ? "border-amber-core/45 bg-amber-core/10"
          : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16] hover:bg-white/[0.05]"
      }`}
    >
      <span className="flex items-center justify-between">
        <span className={`text-sm font-medium ${active ? "text-amber-glow" : "text-mist-100"}`}>
          {title}
        </span>
        {active ? (
          <span className="font-mono text-2xs uppercase tracking-[0.16em] text-amber-glow">
            active
          </span>
        ) : null}
      </span>
      <span className="mt-1 block text-xs leading-relaxed text-mist-300">{desc}</span>
    </button>
  );
}
