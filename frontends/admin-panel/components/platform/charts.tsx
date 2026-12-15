'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Card } from '@/components/ui/card';

/* Small, dependency-free charts for the platform dashboard. Colours come from the --v1…--v8 slots in globals.css (validated palette, light + dark).
   Every chart has a table view, a legend where there is more than one series, and a hover / focus tooltip (values are never only in the tooltip). */

export const money = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`;
export const compact = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K` : n.toLocaleString('en-US'));
export const slot = (i: number) => `var(--v${(i % 8) + 1})`;

// ---- tooltip (one floating box; follows the pointer or the focused mark)
interface Tip { x: number; y: number; title: string; rows: { key?: string; label: string; value: string }[] }
export function useTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const bind = (t: Omit<Tip, 'x' | 'y'>) => ({
    onPointerMove: (e: React.PointerEvent) => setTip({ ...t, x: e.clientX, y: e.clientY }),
    onPointerLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setTip({ ...t, x: r.left + r.width / 2, y: r.top }); },
    onBlur: () => setTip(null),
  });
  const layer = tip && (
    <div role="tooltip" className="pointer-events-none fixed z-50 min-w-32 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg" style={{ left: Math.min(tip.x + 14, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 200), top: tip.y + 14 }}>
      <p className="text-muted">{tip.title}</p>
      {tip.rows.map((r, i) => (
        <p key={i} className="mt-0.5 flex items-center gap-2">
          {r.key && <span aria-hidden className="h-0.5 w-3 rounded" style={{ background: r.key }} />}
          <span className="text-sm font-semibold text-fg">{r.value}</span><span className="text-muted">{r.label}</span>
        </p>
      ))}
    </div>
  );
  return { bind, layer };
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null); const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return; const el = ref.current;
    const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

// ---- card with title, subtitle, legend slot and a "table" switch
export function ChartCard({ title, sub, table, tableLabel, chartLabel, legend, children, className = '' }: {
  title: string; sub?: string; table: { head: string[]; rows: (string | number)[][] }; tableLabel: string; chartLabel: string; legend?: ReactNode; children: ReactNode; className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className={`viz flex min-w-0 flex-col p-4 sm:p-5 ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><h3 className="font-semibold">{title}</h3>{sub && <p className="text-xs text-muted">{sub}</p>}</div>
        <button type="button" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable} className="shrink-0 rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:text-fg">{asTable ? chartLabel : tableLabel}</button>
      </div>
      {legend && !asTable && <div className="mt-2">{legend}</div>}
      <div className="mt-3 min-h-0 flex-1">
        {asTable ? (
          <div className="max-h-64 overflow-auto"><table className="w-full text-sm"><thead><tr>{table.head.map((h) => <th key={h} className="px-2 py-1 text-left text-xs font-medium text-muted">{h}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((c, j) => <td key={j} className={`px-2 py-1.5 ${j ? 'tabular-nums' : ''}`}>{c}</td>)}</tr>)}</tbody></table></div>
        ) : children}
      </div>
    </Card>
  );
}

export const Legend = ({ items }: { items: { label: string; color: string; value?: string }[] }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">{items.map((i) => <li key={i.label} className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-sm" style={{ background: i.color }} /><span className="text-fg">{i.label}</span>{i.value !== undefined && <span>{i.value}</span>}</li>)}</ul>
);

const niceMax = (v: number) => { if (v <= 0) return 4; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };

// ---- columns (bars grow from one baseline, rounded top, ≤ 24px)
export function Columns({ data, color = 'var(--v1)', height = 200, fmt = compact, unit }: { data: { label: string; value: number; tip?: string }[]; color?: string; height?: number; fmt?: (n: number) => string; unit: string }) {
  const [ref, w] = useWidth<HTMLDivElement>(); const { bind, layer } = useTip();
  const padL = 40, padB = 22, padT = 10, H = height;
  const max = niceMax(Math.max(...data.map((d) => d.value), 0)); const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => max * f);
  const inner = Math.max(0, w - padL - 4); const slotW = data.length ? inner / data.length : 0; const bw = Math.min(24, Math.max(4, slotW * 0.6));
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  const every = Math.ceil(data.length / Math.max(1, Math.floor(inner / 44)));
  const last = data.length - 1;
  return (
    <div ref={ref} className="relative w-full">
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label={unit}>
          {ticks.map((t) => <g key={t}><line x1={padL} x2={w - 4} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--v-axis)' : 'var(--v-grid)'} /><text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--v-ink2)">{fmt(t)}</text></g>)}
          {data.map((d, i) => {
            const x = padL + slotW * i + (slotW - bw) / 2; const top = y(d.value); const h = Math.max(0, H - padB - top);
            return (
              <g key={d.label} tabIndex={0} role="img" aria-label={`${d.label}: ${fmt(d.value)}`} className="outline-none" {...bind({ title: d.label, rows: [{ key: color, label: unit, value: d.tip ?? fmt(d.value) }] })}>
                <rect x={padL + slotW * i} y={padT} width={slotW} height={H - padT - padB} fill="transparent" />
                {h > 0 && <path d={`M${x},${H - padB} V${top + 4} a4,4 0 0 1 4,-4 h${bw - 8} a4,4 0 0 1 4,4 V${H - padB} Z`} fill={color} />}
                {i === last && d.value > 0 && <text x={x + bw / 2} y={top - 5} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--v-ink)">{fmt(d.value)}</text>}
                {(i % every === 0 || i === last) && <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--v-ink2)">{d.label}</text>}
              </g>
            );
          })}
        </svg>
      )}
      {layer}
    </div>
  );
}

// ---- line with a faint area, crosshair + end dot
export function Trend({ data, color = 'var(--v3)', height = 200, unit, fmt = compact }: { data: { label: string; value: number }[]; color?: string; height?: number; unit: string; fmt?: (n: number) => string }) {
  const [ref, w] = useWidth<HTMLDivElement>(); const { bind, layer } = useTip(); const [hover, setHover] = useState<number | null>(null);
  const padL = 40, padB = 22, padT = 12, padR = 14, H = height;
  const max = niceMax(Math.max(...data.map((d) => d.value), 0)); const ticks = [0, 0.5, 1].map((f) => max * f);
  const x = (i: number) => padL + (data.length > 1 ? ((w - padL - padR) * i) / (data.length - 1) : (w - padL - padR) / 2);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.value)}`).join(' ');
  const every = Math.ceil(data.length / Math.max(1, Math.floor((w - padL) / 44)));
  const pick = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - padL) / Math.max(1, w - padL - padR)) * (data.length - 1));
    const j = Math.min(data.length - 1, Math.max(0, i)); setHover(j); return j;
  };
  const cur = hover ?? data.length - 1;
  return (
    <div ref={ref} className="relative w-full">
      {w > 0 && data.length > 0 && (
        <svg width={w} height={H} role="img" aria-label={unit}>
          {ticks.map((t) => <g key={t}><line x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--v-axis)' : 'var(--v-grid)'} /><text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--v-ink2)">{fmt(t)}</text></g>)}
          <path d={`${line} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={color} opacity=".1" />
          <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {data.map((d, i) => (i % every === 0 || i === data.length - 1) && <text key={d.label} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize="10" fill="var(--v-ink2)">{d.label}</text>)}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={padT} y2={y(0)} stroke="var(--v-axis)" />}
          <circle cx={x(cur)} cy={y(data[cur].value)} r="4" fill={color} stroke="var(--surface)" strokeWidth="2" />
          <rect x={padL} y={0} width={Math.max(0, w - padL)} height={H} fill="transparent" tabIndex={0} aria-label={`${unit}: ${data.map((d) => `${d.label} ${fmt(d.value)}`).join(', ')}`}
            onPointerMove={(e) => { const j = pick(e); bind({ title: data[j].label, rows: [{ key: color, label: unit, value: fmt(data[j].value) }] }).onPointerMove(e); }}
            onPointerLeave={() => { setHover(null); bind({ title: '', rows: [] }).onPointerLeave(); }} />
        </svg>
      )}
      {layer}
    </div>
  );
}

// ---- ranked horizontal bars (value at the tip)
export function HBars({ rows, color = 'var(--v1)', fmt = (n: number) => n.toLocaleString('en-US'), unit, colorBy }: { rows: { label: string; value: number; note?: string }[]; color?: string; fmt?: (n: number) => string; unit: string; colorBy?: (i: number) => string }) {
  const { bind, layer } = useTip(); const max = Math.max(...rows.map((r) => r.value), 1);
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-muted">—</p>;
  return (
    <ul className="grid gap-2.5">
      {rows.map((r, i) => (
        <li key={r.label} tabIndex={0} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 rounded text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent/40 sm:grid-cols-[minmax(0,11rem)_1fr_auto]" {...bind({ title: r.label, rows: [{ key: colorBy ? colorBy(i) : color, label: unit, value: fmt(r.value) }, ...(r.note ? [{ label: r.note, value: '' }] : [])] })}>
          <span className="truncate" title={r.label}>{r.label}</span>
          <span className="h-2.5 rounded-r-[4px] bg-line/40"><span className="block h-full rounded-r-[4px]" style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: colorBy ? colorBy(i) : color }} /></span>
          <span className="min-w-8 text-right tabular-nums font-medium">{fmt(r.value)}</span>
        </li>
      ))}
      {layer}
    </ul>
  );
}

// ---- one whole split into parts (tall segmented bar; share printed inside when it fits)
export function Segmented({ parts, unit, fmt = (n: number) => n.toLocaleString('en-US') }: { parts: { label: string; value: number; color: string }[]; unit: string; fmt?: (n: number) => string }) {
  const { bind, layer } = useTip(); const total = parts.reduce((a, p) => a + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  if (!total) return <p className="py-6 text-center text-sm text-muted">—</p>;
  return (
    <div>
      <div className="flex h-7 gap-0.5" role="img" aria-label={shown.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(', ')}>
        {shown.map((p) => {
          const pct = (p.value / total) * 100;
          return <span key={p.label} tabIndex={0} className="grid min-w-1 place-items-center rounded-[4px] text-[11px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent/50" style={{ width: `${pct}%`, background: p.color, color: p.color === 'var(--v4)' ? '#0b0b0b' : '#fff' }} {...bind({ title: p.label, rows: [{ key: p.color, label: unit, value: fmt(p.value) }, { label: '', value: `${Math.round(pct)}%` }] })}>{pct >= 9 ? `${Math.round(pct)}%` : ''}</span>;
        })}
      </div>
      <Legend items={parts.map((p) => ({ label: p.label, color: p.color, value: fmt(p.value) }))} />
      {layer}
    </div>
  );
}

// ---- headline numbers
export function Delta({ now, before, goodUp = true, label }: { now: number; before: number; goodUp?: boolean; label: string }) {
  if (before === 0 && now === 0) return null;
  const pct = before === 0 ? null : Math.round(((now - before) / before) * 100); const up = now >= before; const good = up === goodUp;
  return <span className="inline-flex items-center gap-1 text-xs" style={{ color: good ? 'var(--v-good)' : 'var(--v-bad)' }}><span aria-hidden>{up ? '▲' : '▼'}</span><b className="font-semibold">{pct === null ? 'new' : `${up ? '+' : ''}${pct}%`}</b><span className="text-muted">{label}</span></span>;
}
export function Tile({ label, value, sub, children }: { label: string; value: ReactNode; sub?: string; children?: ReactNode }) {
  return <Card className="p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1.5 text-2xl font-semibold">{value}</p>{sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}{children}</Card>;
}
