import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";

import { api } from "@/api/client";
import type { EvidenceView } from "@/api/types";
import { EASE } from "@/components/ui/Motion";
import { EmptyState, LoadingRows, ToneChip } from "@/components/ui/Card";
import { TOOL_LABEL, formatDateTime, formatDecimal, formatNumber } from "@/lib/format";
import { useAsyncData } from "@/hooks/useChannel";

/**
 * 证据抽屉：右侧滑出，键盘 Esc 关闭。
 * 展示 evidence_no、来源系统与引用、观测时间、置信度、可验证摘要与哈希。
 */
export function EvidenceDrawer({
  open,
  missionNo,
  focusEvidenceNo,
  onClose,
}: {
  open: boolean;
  missionNo: string | null;
  focusEvidenceNo?: string | null;
  onClose: () => void;
}) {
  const { data, loading, error } = useAsyncData(
    () => (missionNo ? api.missionEvidence(missionNo, 200) : Promise.resolve(null)),
    [missionNo, open],
    { enabled: open && Boolean(missionNo) },
  );

  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelected(focusEvidenceNo ?? null);
  }, [open, focusEvidenceNo]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  const items = data?.items ?? [];
  const current = useMemo(
    () => items.find((item) => item.evidence_no === selected) ?? items[0] ?? null,
    [items, selected],
  );

  const stats = useMemo(() => {
    if (!items.length) return null;
    const tools = new Set(items.map((item) => item.tool_name));
    const systems = new Set(items.map((item) => item.source_system));
    const confidence =
      items.reduce((sum, item) => sum + Number(item.confidence || 0), 0) / items.length;
    return { tools: tools.size, systems: systems.size, confidence };
  }, [items]);

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.26 }}
            onClick={onClose}
            className="fixed inset-0 z-40 bg-ink-950/60 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.44, ease: EASE }}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[46rem] flex-col border-l border-white/[0.08] bg-ink-900/95 backdrop-blur-2xl"
          >
            <header className="flex items-start justify-between gap-4 border-b border-white/[0.07] px-6 py-5">
              <div className="min-w-0">
                <div className="label mb-1.5">Evidence Chain</div>
                <h3 className="truncate text-base font-semibold tracking-tight text-mist-50">
                  证据明细 · {missionNo ?? "—"}
                </h3>
                <p className="mt-1 text-xs text-mist-300">
                  每个关键结论都必须引用证据编号；证据来自只读工具调用，写入后不可篡改。
                </p>
              </div>
              <button type="button" onClick={onClose} className="btn-ghost shrink-0 px-3 py-1.5 text-xs">
                关闭 (Esc)
              </button>
            </header>

            {stats ? (
              <div className="grid grid-cols-4 gap-px border-b border-white/[0.07] bg-white/[0.02]">
                <Stat label="证据条目" value={formatNumber(items.length)} />
                <Stat label="涉及工具" value={formatNumber(stats.tools)} />
                <Stat label="来源系统" value={formatNumber(stats.systems)} />
                <Stat label="平均置信度" value={formatDecimal(stats.confidence)} />
              </div>
            ) : null}

            <div className="flex min-h-0 flex-1">
              <div className="w-[17rem] shrink-0 overflow-y-auto border-r border-white/[0.06] px-3 py-3">
                {loading && !items.length ? (
                  <LoadingRows rows={4} />
                ) : items.length === 0 ? (
                  <p className="px-2 py-6 text-xs leading-relaxed text-mist-300">
                    该任务暂无证据记录。只读工具调用完成后，证据会连带哈希一并写入。
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {items.map((item) => (
                      <li key={item.evidence_no}>
                        <button
                          type="button"
                          onClick={() => setSelected(item.evidence_no)}
                          className={`w-full rounded-xl border px-3 py-2.5 text-left transition-all duration-300 ease-silk ${
                            current?.evidence_no === item.evidence_no
                              ? "border-amber-core/40 bg-amber-core/[0.09]"
                              : "border-white/[0.06] bg-white/[0.02] hover:border-white/[0.13] hover:bg-white/[0.04]"
                          }`}
                        >
                          <span className="num block text-2xs text-amber-glow/90">
                            {item.evidence_no}
                          </span>
                          <span className="mt-1 block truncate text-xs text-mist-100">
                            {TOOL_LABEL[item.tool_name] ?? item.tool_name}
                          </span>
                          <span className="mt-0.5 block truncate font-mono text-[10px] text-mist-300/70">
                            {item.source_reference}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
                {error ? (
                  <EmptyState
                    title="证据读取失败"
                    description={error.message}
                  />
                ) : current ? (
                  <EvidenceDetail item={current} />
                ) : (
                  <EmptyState title="选择左侧证据条目" description="可查看来源、置信度、载荷与哈希。" />
                )}
              </div>
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-5 py-3.5">
      <div className="label mb-1">{label}</div>
      <div className="num text-sm text-mist-100">{value}</div>
    </div>
  );
}

function EvidenceDetail({ item }: { item: EvidenceView }) {
  return (
    <motion.div
      key={item.evidence_no}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: EASE }}
      className="space-y-5"
    >
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="num text-sm text-amber-glow">{item.evidence_no}</span>
          <ToneChip label={item.evidence_type} tone="info" />
          <ToneChip label={TOOL_LABEL[item.tool_name] ?? item.tool_name} tone="idle" />
        </div>
        <h4 className="mt-3 text-base font-medium text-mist-50">{item.source_reference}</h4>
        <p className="mt-1 text-xs text-mist-300">
          {item.source_system} · 观测于 {formatDateTime(item.observed_at)} · 置信度{" "}
          {formatDecimal(item.confidence)}
        </p>
      </div>

      <div>
        <div className="label mb-2">Evidence Payload</div>
        <pre className="max-h-[22rem] overflow-auto rounded-xl border border-white/[0.07] bg-ink-950/70 p-4 font-mono text-[11px] leading-relaxed text-mist-200">
          {JSON.stringify(item.evidence_payload, null, 2)}
        </pre>
      </div>

      <div>
        <div className="label mb-2">SHA-256 Content Hash</div>
        <p className="break-all rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 font-mono text-[11px] leading-relaxed text-mist-300">
          {item.evidence_hash}
        </p>
        <p className="mt-2 text-[11px] leading-relaxed text-mist-300/80">
          证据载荷与哈希同时写入审计链，用于事后复盘与防篡改校验。
        </p>
      </div>
    </motion.div>
  );
}
