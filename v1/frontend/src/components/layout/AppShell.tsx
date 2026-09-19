import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { probeBackend } from "@/api/channel";
import { api, resetDemoData, switchChannel } from "@/api/client";
import type { DemoAdvanceResult, DemoSandboxState } from "@/api/types";
import { useChannel } from "@/hooks/useChannel";
import { PageErrorBoundary } from "./PageErrorBoundary";

const NAV = [
  { to: "/", label: "经营看板" },
  { to: "/assistant", label: "经营助手" },
  { to: "/monitoring", label: "巡查" },
  { to: "/capabilities", label: "系统能力" },
];

export default function AppShell() {
  const location = useLocation();
  const assistantLayout = location.pathname === "/assistant";
  const channel = useChannel();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showChannelDialog, setShowChannelDialog] = useState(false);

  useEffect(() => {
    void probeBackend();
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/95">
        <div className="mx-auto flex h-14 max-w-[86rem] items-center gap-6 px-4 sm:px-6">
          <Brand />

          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((item) => (
              <NavItem key={item.to} {...item} />
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <ChannelBadge channel={channel} onClick={() => setShowChannelDialog(true)} />
            <button
              type="button"
              onClick={() => setMenuOpen((value) => !value)}
              className="btn-ghost px-2.5 py-1.5 text-xs md:hidden"
              aria-label="切换导航"
            >
              菜单
            </button>
          </div>
        </div>

        {menuOpen ? (
          <nav className="anim-fade border-t border-line bg-surface md:hidden">
              <div className="flex flex-col px-4 py-2">
                {NAV.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === "/"}
                    className={({ isActive }) =>
                      `rounded-lg px-3 py-2.5 text-sm transition-colors duration-200 ${
                        isActive ? "bg-accent-soft text-accent-deep" : "text-ink-soft hover:bg-canvas-alt"
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}
            </div>
          </nav>
        ) : null}
      </header>

      <main
        className={
          assistantLayout
            ? "mx-auto h-[calc(100dvh-3.5rem)] max-w-[86rem] overflow-hidden px-4 sm:px-6"
            : "mx-auto max-w-[86rem] px-4 py-7 sm:px-6"
        }
      >
        {/*
          只做入场淡入，页面立即挂载。
          这里刻意不用 AnimatePresence mode="wait"：它要求"旧页面的退出动画结束"才挂载
          新页面，一旦退出回调丢失，新页面就永不挂载 —— 表现为切换导航后整页空白。
          现在即使动画失效，最坏也只是没有淡入效果，不会空白。
        */}
        <div
          key={location.pathname}
          className={assistantLayout ? "anim-fade h-full" : "anim-fade"}
        >
          <PageErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </PageErrorBoundary>
        </div>
      </main>

      {showChannelDialog ? (
        <ChannelDialog channel={channel} onClose={() => setShowChannelDialog(false)} />
      ) : null}
    </div>
  );
}

function Brand() {
  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
        <span className="h-2 w-2 rounded-[2px] bg-white" />
      </span>
      <span className="whitespace-nowrap text-sm font-semibold tracking-tight text-ink">
        麦序食品
      </span>
      <span className="hidden whitespace-nowrap text-2xs text-faint lg:inline">
        经营闭环 Agent
      </span>
    </div>
  );
}

function NavItem({ to, label }: { to: string; label: string }) {
  return (
    <NavLink
      to={to}
      end={to === "/"}
      className={({ isActive }) =>
        `relative rounded-lg px-3 py-1.5 text-sm transition-colors duration-200 ${
          isActive ? "text-ink" : "text-muted hover:text-ink"
        }`
      }
    >
      {({ isActive }) => (
        <>
          {label}
          {isActive ? (
            <span className="absolute inset-x-3 -bottom-[13px] h-[2px] rounded-full bg-accent" />
          ) : null}
        </>
      )}
    </NavLink>
  );
}

function ChannelBadge({
  channel,
  onClick,
}: {
  channel: ReturnType<typeof useChannel>;
  onClick: () => void;
}) {
  const { label, dot } = channelMeta(channel.channel);
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink-soft transition-colors duration-200 hover:border-line-strong"
      title={channel.detail}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function channelMeta(channel: string): { label: string; dot: string } {
  if (channel === "real") return { label: "真实连接", dot: "bg-signal-ok" };
  if (channel === "sandbox") return { label: "演示沙盒", dot: "bg-accent" };
  if (channel === "mock") return { label: "离线演示", dot: "bg-signal-warn" };
  return { label: "探测中", dot: "bg-faint" };
}

function ChannelDialog({
  channel,
  onClose,
}: {
  channel: ReturnType<typeof useChannel>;
  onClose: () => void;
}) {
  const [sandbox, setSandbox] = useState<DemoSandboxState | null>(null);
  const [advanceResult, setAdvanceResult] = useState<DemoAdvanceResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (channel.channel !== "sandbox") return;
    setError(null);
    api.demoState().then(setSandbox).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason));
    });
  }, [channel.channel]);

  /**
   * 推进日期：只生成业务数据，立即返回。
   * 以前这里会顺带同步等一次模型调查（2~3 分钟），弹窗整个卡住，
   * 客户以为"推进失败"。调查改成下面的独立按钮，由客户主动触发。
   */
  const advance = async (days: 1 | 7 | 30) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.advanceDemo(days, false);
      setAdvanceResult(result);
      setSandbox(await api.demoState());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  /** 手动执行一次巡查。这是耗时较长的动作，单独按钮 + 明确的等待提示。 */
  const inspectNow = async () => {
    setInspecting(true);
    setError(null);
    try {
      const outcome = await api.runMonitoringNow();
      setAdvanceResult((prev) =>
        prev
          ? {
              ...prev,
              monitoring_status: outcome.status,
              monitoring_triggered: outcome.agent_triggered,
              mission_no: outcome.mission_no,
              monitoring_error: outcome.error_message ?? null,
            }
          : prev,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setInspecting(false);
    }
  };

  const resetSandbox = async () => {
    if (!window.confirm("确定恢复演示沙盒到初始日期并删除推进后生成的数据吗？")) return;
    setBusy(true);
    setError(null);
    try {
      await api.resetDemoSandbox();
      setAdvanceResult(null);
      setSandbox(await api.demoState());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="anim-fade fixed inset-0 z-40 flex items-center justify-center bg-ink/20 px-4"
      onClick={onClose}
    >
      <div
        className="panel anim-pop max-h-[90vh] w-full max-w-lg overflow-y-auto p-6 shadow-sm"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 className="text-base font-semibold text-ink">数据来源</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          真实连接只读企业数据；演示沙盒使用本地麦序数据库，允许推进业务日期并生成可复现的数据变化；
          后端不可用时仍可切换到离线演示。
        </p>

        <div className="mt-5 space-y-2">
          <ChannelOption
            active={channel.channel === "real" && channel.origin === "auto"}
            title="自动连接"
            desc="优先连接后端；不可用时回退到离线演示"
            onClick={() => {
              switchChannel(null);
              onClose();
            }}
          />
          <ChannelOption
            active={channel.channel === "sandbox"}
            title="演示沙盒"
            desc="连接本地模拟 MySQL，可推进日期、生成数据并立即巡查"
            onClick={() => switchChannel("sandbox")}
          />
          <ChannelOption
            active={channel.channel === "real" && channel.origin === "manual"}
            title="强制真实后端"
            desc="只读使用当前企业数据库，不允许生成或修改业务数据"
            onClick={() => {
              switchChannel("real");
              onClose();
            }}
          />
          <ChannelOption
            active={channel.channel === "mock" && channel.origin === "manual"}
            title="离线演示"
            desc="不连接数据库，仅用于后端不可用时展示界面"
            onClick={() => {
              switchChannel("mock");
              onClose();
            }}
          />
        </div>

        {channel.channel === "sandbox" ? (
          <div className="mt-5 border-t border-line pt-5">
            <div className="flex items-end justify-between gap-4">
              <div>
                <div className="label mb-1">当前模拟日期</div>
                <div className="text-xl font-semibold text-ink">
                  {sandbox?.simulation_date ?? "读取中…"}
                </div>
              </div>
              <div className="text-right text-xs leading-relaxed text-muted">
                推进会确定性生成业务事件
                <br />
                并立即返回，不需要等待模型
              </div>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {([1, 7, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  disabled={busy || inspecting}
                  onClick={() => void advance(days)}
                  className="btn-ghost disabled:cursor-wait"
                >
                  {busy ? "推进中…" : `推进 ${days} 天`}
                </button>
              ))}
            </div>
            {advanceResult ? (
              <div className="mt-3 rounded-xl bg-surface-sunken px-3.5 py-3 text-xs leading-relaxed text-ink-soft">
                已推进到 <span className="font-medium">{advanceResult.to_date}</span>
                （{advanceResult.from_date} 起 {advanceResult.days_advanced} 天）：新增订单{" "}
                {advanceResult.generated_counts.sales_orders ?? 0} 个、库存批次{" "}
                {advanceResult.generated_counts.inventory_lots ?? 0} 个、采购单{" "}
                {advanceResult.generated_counts.purchase_orders ?? 0} 个、发票{" "}
                {advanceResult.generated_counts.invoices ?? 0} 张、投诉{" "}
                {advanceResult.generated_counts.quality_complaints ?? 0} 条。
                {advanceResult.monitoring_error ? (
                  // 日期推进与巡查是两步：巡查失败不代表推进失败，必须分开说清楚
                  <span className="mt-2 block text-signal-risk">
                    巡查未完成：{advanceResult.monitoring_error}
                  </span>
                ) : advanceResult.monitoring_status ? (
                  <span className="mt-2 block text-muted">
                    巡查状态：{advanceResult.monitoring_status}
                    {advanceResult.mission_no ? ` · ${advanceResult.mission_no}` : ""}
                  </span>
                ) : null}
              </div>
            ) : null}

            {/*
              巡查单独一个按钮：它会真的调用模型（一次 2~3 分钟），
              必须由客户主动触发并显示明确的等待文案，而不是藏在"推进"里。
            */}
            <div className="mt-3 rounded-xl border border-line px-3.5 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink-soft">立即执行一次巡查</div>
                  <p className="mt-0.5 text-2xs leading-relaxed text-muted">
                    生成数据后让 Agent 主动体检一次。会调用大模型，约需 1~3 分钟。
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || inspecting}
                  onClick={() => void inspectNow()}
                  className="btn-primary shrink-0 text-xs disabled:cursor-wait"
                >
                  {inspecting ? "巡查中…" : "开始巡查"}
                </button>
              </div>
            </div>
            {error ? <div className="mt-3 text-xs text-signal-danger">{error}</div> : null}
          </div>
        ) : null}

        <div className="mt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (channel.channel === "sandbox") {
                void resetSandbox();
              } else {
                resetDemoData();
                window.location.reload();
              }
            }}
            className="text-xs text-muted transition-colors duration-200 hover:text-signal-danger disabled:opacity-45"
          >
            {channel.channel === "sandbox" ? "重置演示沙盒" : "重置离线演示"}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost">
            关闭
          </button>
        </div>
      </div>
    </div>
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
      className={`w-full rounded-xl border px-4 py-3 text-left transition-colors duration-200 ${
        active
          ? "border-accent-line bg-accent-soft"
          : "border-line bg-surface hover:border-line-strong hover:bg-canvas-alt"
      }`}
    >
      <span className="flex items-center justify-between">
        <span className={`text-sm font-medium ${active ? "text-accent-deep" : "text-ink"}`}>
          {title}
        </span>
        {active ? <span className="text-2xs text-accent">当前</span> : null}
      </span>
      <span className="mt-1 block text-xs leading-relaxed text-muted">{desc}</span>
    </button>
  );
}
