'use client';
import { Card } from '@/components/ui/card';
import { ChartCard, Columns, Delta, HBars, Segmented, Tile, Trend, compact, money, slot } from './charts';
import { LBL } from './labels';
import { AnalyticsPage, Section, type P } from './analytics-page';

export function PlatformRevenue({ text, bn }: { text: P; bn: boolean }) {
  return (
    <AnalyticsPage text={text} title={(bn ? LBL.bn : LBL.en).nav.revenue} icon="wallet">
      {({ data, a, c, n, k, fill, planColor, label, stateText }) => (
        <>
          <Section title={a.sec.money}>
            <div className="grid gap-3 lg:grid-cols-3">
              <Card className="p-5 lg:col-span-1">
                <p className="text-sm text-muted">{a.heroLabel}</p>
                <p className="mt-2 text-5xl font-semibold tracking-tight" id="hero-revenue">{money(n('revenue_30d'))}</p>
                <div className="mt-2"><Delta now={n('revenue_30d')} before={n('revenue_prev_30d')} label={a.vsPrev} /></div>
                <p className="mt-4 text-xs text-muted">{a.total}: <b className="text-fg">{money(n('revenue_total'))}</b></p>
              </Card>
              <div className="grid grid-cols-2 gap-3 lg:col-span-2 lg:grid-cols-3">
                <Tile label={a.kpi.mrr} value={money(n('mrr_estimate'))} sub={a.kpi.mrrSub} />
                <Tile label={a.kpi.paying} value={n('paying_centers')} sub={fill(a.kpi.payingSub, n('paid_share_percent'))} />
                <Tile label={a.kpi.trial} value={n('trial_centers')} sub={a.kpi.trialSub} />
                <Tile label={a.kpi.arpu} value={money(n('arpu'))} sub={a.kpi.arpuSub} />
                <Tile label={a.kpi.expiring7} value={n('expiring_7d')} sub={`${n('expiring_30d')} · ${a.kpi.expiring30}`} />
                <Tile label={a.kpi.lapsed} value={n('lapsed')} sub={a.kpi.lapsedSub} />
              </div>
            </div>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <ChartCard title={c.revenue} sub={c.revenueSub} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.when, c.amount, c.count], rows: data.series.revenue.map((r) => [r.month, money(r.amount), r.payments]) }}>
                <Columns data={data.series.revenue.map((r) => ({ label: label(r.month), value: r.amount, tip: money(r.amount) }))} fmt={(v) => (v >= 1000 ? compact(v) : String(Math.round(v)))} unit={c.unitBdt} />
              </ChartCard>
              <ChartCard title={c.planValue} sub={c.planValueSub} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.plan, c.count, c.amount], rows: data.breakdown.plans.map((p) => [p.name, p.centers, money(p.monthly_value)]) }}>
                <HBars rows={data.breakdown.plans.map((p) => ({ label: p.name, value: p.monthly_value, note: `${p.centers} ${c.unitCenters}` }))} fmt={money} unit={c.unitBdt} colorBy={(i) => slot(i)} />
              </ChartCard>
              <ChartCard title={c.revByPlan} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.plan, c.count, c.amount], rows: data.breakdown.revenue_by_plan.map((r) => [r.k, r.n, money(r.amt)]) }}>
                <HBars rows={data.breakdown.revenue_by_plan.map((r) => ({ label: r.k, value: r.amt, note: `${r.n}` }))} fmt={money} unit={c.unitBdt} />
              </ChartCard>
              <ChartCard title={c.payStatus} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.outcome, c.count, c.amount], rows: data.breakdown.payment_status.map((r) => [stateText(r.k), r.n, money(r.amt ?? 0)]) }}>
                <Segmented unit={c.count} parts={data.breakdown.payment_status.map((r) => ({ label: stateText(r.k), value: r.n, color: r.k === 'succeeded' ? 'var(--v6)' : r.k === 'failed' ? 'var(--v8)' : r.k === 'initiated' ? 'var(--v4)' : 'var(--v1)' }))} />
              </ChartCard>
              <ChartCard title={c.payProvider} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.plan, c.count, c.amount], rows: data.breakdown.payment_provider.map((r) => [r.k, r.n, money(r.amt ?? 0)]) }}>
                <HBars rows={data.breakdown.payment_provider.map((r) => ({ label: r.k, value: r.amt ?? 0, note: `${r.n}` }))} fmt={money} unit={c.unitBdt} color="var(--v7)" />
              </ChartCard>
              <ChartCard title={c.payMethod} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.plan, c.count, c.amount], rows: data.breakdown.payment_method.map((r) => [r.k, r.n, money(r.amt ?? 0)]) }}>
                <HBars rows={data.breakdown.payment_method.map((r) => ({ label: r.k, value: r.amt ?? 0, note: `${r.n}` }))} fmt={money} unit={c.unitBdt} color="var(--v5)" />
              </ChartCard>
            </div>
          </Section>
        </>
      )}
    </AnalyticsPage>
  );
}
