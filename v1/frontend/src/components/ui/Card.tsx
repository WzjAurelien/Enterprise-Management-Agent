import type { ReactNode } from "react";

import { statusMeta, toneClasses, toneDot, type StatusMeta } from "@/lib/format";
import { LiveDot } from "./Motion";

export function Panel({
  children,
  className = "",
  hover = false,
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  hover?: boolean;
  padded?: boolean;
}) {
  return (
    <div
      className={`panel ${hover ? "panel-hover" : ""} ${padded ? "p-5 sm:p-6" : ""} ${className}`}
    >
      {children}
    </div>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  action,
  className = "",
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex items-end justify-between gap-6 ${className}`}>
      <div className="min-w-0">
        {eyebrow ? <div className="label mb-2">{eyebrow}</div> : null}
        <h2 className="text-lg font-semibold tracking-tightest text-ink sm:text-xl">
          {title}
        </h2>
        {description ? (
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function StatusChip({
  status,
  label,
  running,
  tone,
  className = "",
}: {
  status?: string | null;
  label?: string;
  running?: boolean;
  tone?: StatusMeta["tone"];
  className?: string;
}) {
  const meta = status ? statusMeta(status) : null;
  const resolvedTone = tone ?? meta?.tone ?? "idle";
  const resolvedLabel = label ?? meta?.label ?? status ?? "—";
  const isRunning = running ?? meta?.running ?? false;
  return (
    <span className={`chip ${toneClasses(resolvedTone)} ${className}`}>
      {isRunning ? <LiveDot tone={resolvedTone === "ok" ? "ok" : "info"} /> : null}
      {resolvedLabel}
    </span>
  );
}

export function ToneChip({
  label,
  tone,
  className = "",
}: {
  label: string;
  tone: StatusMeta["tone"];
  className?: string;
}) {
  return <span className={`chip ${toneClasses(tone)} ${className}`}>{label}</span>;
}

export function ToneDot({ tone }: { tone: StatusMeta["tone"] }) {
  return <span className={`h-1.5 w-1.5 rounded-full ${toneDot(tone)}`} />;
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line bg-surface-sunken px-6 py-14 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-canvas-alt">
        <span className="h-2 w-2 rounded-full bg-faint" />
      </div>
      <div className="text-sm font-medium text-ink">{title}</div>
      {description ? (
        <p className="max-w-md text-xs leading-relaxed text-muted">{description}</p>
      ) : null}
      {action}
    </div>
  );
}

export function LoadingRows({ rows = 3, className = "" }: { rows?: number; className?: string }) {
  return (
    <div className={`space-y-3 ${className}`}>
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          className="relative h-14 overflow-hidden rounded-xl border border-line bg-surface-sunken"
        >
        </div>
      ))}
    </div>
  );
}

export function KeyValue({
  items,
  columns = 2,
}: {
  items: { label: string; value: ReactNode; mono?: boolean }[];
  columns?: 1 | 2 | 3 | 4;
}) {
  const grid =
    columns === 1
      ? "grid-cols-1"
      : columns === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : columns === 3
          ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
          : "grid-cols-2 lg:grid-cols-4";
  return (
    <dl className={`grid gap-x-6 gap-y-4 ${grid}`}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="label mb-1.5">{item.label}</dt>
          <dd
            className={`truncate text-sm text-ink ${item.mono ? "num" : ""}`}
            title={typeof item.value === "string" ? item.value : undefined}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
