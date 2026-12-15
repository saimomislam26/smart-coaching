'use client';
import { Card } from '@/components/ui/card';
import { ChartCard, Columns, Delta, HBars, Segmented, Tile, Trend, compact, money, slot } from './charts';
import { LBL } from './labels';
import { AnalyticsPage, Section, type P } from './analytics-page';

export function PlatformGrowth({ text, bn }: { text: P; bn: boolean }) {
  return (
    <AnalyticsPage text={text} title={(bn ? LBL.bn : LBL.en).nav.growth} icon="chart">
      {({ data, a, c, n, k, fill, planColor, label, stateText }) => (
        <>
          <Section title={a.sec.growth}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label={a.kpi.centers} value={n('centers_total')} sub={fill(a.kpi.centersSub, n('centers_active'))} />
              <Tile label={a.kpi.new30} value={n('new_30d')}><div className="mt-1"><Delta now={n('new_30d')} before={n('new_prev_30d')} label={a.vsPrev} /></div></Tile>
              <Tile label={text.stats.pending} value={n('centers_pending')} />
              <Tile label={text.stats.suspended} value={n('centers_suspended')} />
            </div>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <ChartCard title={c.centersOver} sub={c.centersOverSub} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.when, c.unitCenters], rows: data.series.total_centers.map((r) => [r.month, r.count]) }}>
                <Trend data={data.series.total_centers.map((r) => ({ label: label(r.month), value: r.count }))} unit={c.unitCenters} color="var(--v3)" />
              </ChartCard>
              <ChartCard title={c.newPer} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.when, c.unitNew], rows: data.series.new_centers.map((r) => [r.month, r.count]) }}>
                <Columns data={data.series.new_centers.map((r) => ({ label: label(r.month), value: r.count }))} color="var(--v3)" unit={c.unitNew} fmt={(v) => String(Math.round(v))} />
              </ChartCard>
            </div>
          </Section>
          <Section title={a.sec.mix}>
            <div className="grid gap-3 lg:grid-cols-2">
              <ChartCard title={c.planMix} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.plan, c.count], rows: data.breakdown.plans.map((p) => [p.name, p.centers]) }}>
                <Segmented unit={c.unitCenters} parts={data.breakdown.plans.map((p) => ({ label: p.name, value: p.centers, color: planColor(p.code) }))} />
              </ChartCard>
              <ChartCard title={c.status} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.outcome, c.count], rows: data.breakdown.status.map((r) => [text.statuses[r.k] ?? r.k, r.n]) }}>
                <Segmented unit={c.unitCenters} parts={data.breakdown.status.map((r) => ({ label: text.statuses[r.k] ?? r.k, value: r.n, color: r.k === 'active' ? 'var(--v6)' : r.k === 'pending' ? 'var(--v4)' : r.k === 'suspended' ? 'var(--v2)' : 'var(--v8)' }))} />
              </ChartCard>
              <ChartCard title={c.districts} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.center, c.count], rows: data.breakdown.district.map((r) => [r.k === 'Unknown' ? c.unknown : r.k, r.n]) }}>
                <HBars rows={data.breakdown.district.map((r) => ({ label: r.k === 'Unknown' ? c.unknown : r.k, value: r.n }))} unit={c.unitCenters} />
              </ChartCard>
              <ChartCard title={c.size} sub={c.sizeSub} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.unitStudents, c.count], rows: data.breakdown.size.map((r) => [r.k, r.n]) }}>
                <Columns data={data.breakdown.size.map((r) => ({ label: r.k, value: r.n }))} unit={c.unitCenters} fmt={(v) => String(Math.round(v))} height={190} color="var(--v7)" />
              </ChartCard>
              <ChartCard title={c.models} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.models, c.count], rows: data.breakdown.models.map((r) => [c.models_[r.k] ?? r.k, r.n]) }}>
                <HBars rows={data.breakdown.models.map((r) => ({ label: c.models_[r.k] ?? r.k, value: r.n }))} unit={c.unitCenters} color="var(--v5)" />
              </ChartCard>
              <ChartCard title={c.type} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.type, c.count], rows: data.breakdown.type.map((r) => [text.types[r.k] ?? r.k, r.n]) }}>
                <Segmented unit={c.unitCenters} parts={data.breakdown.type.map((r, i) => ({ label: text.types[r.k] ?? r.k, value: r.n, color: slot(i) }))} />
              </ChartCard>
            </div>
          </Section>
        </>
      )}
    </AnalyticsPage>
  );
}
