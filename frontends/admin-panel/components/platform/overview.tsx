'use client';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Icon, type IconName } from '@/components/ui/icon';
import { StatusBadge } from './status-badge';
import { date } from './types';
import { ChartCard, Columns, Delta, Tile, Trend, money } from './charts';
import { AnalyticsPage, Section, type P } from './analytics-page';
import { LBL } from './labels';

/** The home page of the platform team: only the basics. Details live on their own pages (Revenue, Growth, Usage, Renewals, Payments). */
export function PlatformOverview({ text, bn }: { text: P; bn: boolean }) {
  const L = bn ? LBL.bn : LBL.en; const o = L.ov;
  return (
    <AnalyticsPage text={text} title={o.title} icon="home">
      {({ a, c, n, fill, label, data, pending }) => {
        const links: { href: string; icon: IconName; label: string; value: number; tone?: string }[] = [
          { href: '/platform/centers?status=pending', icon: 'building', label: o.pending, value: n('centers_pending') },
          { href: '/platform/renewals', icon: 'clock', label: o.ending7, value: n('expiring_7d'), tone: n('expiring_7d') > 0 ? 'text-danger' : '' },
          { href: '/platform/renewals', icon: 'shield', label: o.lapsed, value: n('lapsed'), tone: n('lapsed') > 0 ? 'text-warn' : '' },
        ];
        return (
          <>
            <Section title={a.sec.money}>
              <div className="grid gap-3 lg:grid-cols-3">
                <Card className="p-5">
                  <p className="text-sm text-muted">{o.revenue30}</p>
                  <p className="mt-2 text-5xl font-semibold tracking-tight">{money(n('revenue_30d'))}</p>
                  <div className="mt-2"><Delta now={n('revenue_30d')} before={n('revenue_prev_30d')} label={a.vsPrev} /></div>
                </Card>
                <div className="grid grid-cols-2 gap-3 lg:col-span-2 lg:grid-cols-4">
                  <Tile label={o.mrr} value={money(n('mrr_estimate'))} />
                  <Tile label={o.paying} value={n('paying_centers')} sub={fill(a.kpi.payingSub, n('paid_share_percent'))} />
                  <Tile label={o.trial} value={n('trial_centers')} />
                  <Tile label={o.centers} value={n('centers_total')} sub={fill(a.kpi.centersSub, n('centers_active'))} />
                </div>
              </div>
            </Section>

            <Section title={o.attention}>
              <div className="grid gap-3 sm:grid-cols-3">
                {links.map((l) => (
                  <Link key={l.label} href={l.href} className="group">
                    <Card className="flex items-center justify-between gap-3 p-4 transition group-hover:border-accent/50">
                      <span className="flex items-center gap-3"><Icon name={l.icon} className="h-5 w-5 text-accent" /><span className="text-sm text-muted">{l.label}</span></span>
                      <span className={`text-2xl font-semibold tabular-nums ${l.tone ?? ''}`}>{l.value}</span>
                    </Card>
                  </Link>
                ))}
              </div>
              <Card className="mt-3 p-0">
                <div className="flex items-center justify-between border-b border-line px-5 py-3"><h3 className="font-semibold">{text.pendingTitle}</h3><Link href="/platform/centers?status=pending" className="text-sm text-accent hover:underline">{text.viewAll}</Link></div>
                {pending.length === 0 ? <p className="px-5 py-6 text-center text-sm text-muted">{o.pendingNone}</p> : (
                  <ul className="divide-y divide-line">
                    {pending.map((x) => (
                      <li key={x.id} className="flex items-center justify-between gap-3 px-5 py-3">
                        <div className="min-w-0"><p className="truncate font-medium">{x.name}</p><p className="text-xs text-muted">{x.slug} · {text.types[x.tenant_type] ?? x.tenant_type} · {date(x.created_at)}</p></div>
                        <div className="flex shrink-0 items-center gap-2"><StatusBadge status={x.status} label={text.statuses[x.status] ?? x.status} /><Link href={`/platform/centers/${x.id}`}><Button variant="secondary" className="h-9">{text.open}</Button></Link></div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </Section>

            <Section title={a.sec.growth}>
              <div className="grid gap-3 lg:grid-cols-2">
                <ChartCard title={c.revenue} sub={c.revenueSub} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.when, c.amount, c.count], rows: data.series.revenue.map((r) => [r.month, money(r.amount), r.payments]) }}>
                  <Columns data={data.series.revenue.map((r) => ({ label: label(r.month), value: r.amount, tip: money(r.amount) }))} fmt={(v) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v)))} unit={c.unitBdt} />
                </ChartCard>
                <ChartCard title={c.centersOver} sub={c.centersOverSub} tableLabel={a.table} chartLabel={a.chart} table={{ head: [c.when, c.unitCenters], rows: data.series.total_centers.map((r) => [r.month, r.count]) }}>
                  <Trend data={data.series.total_centers.map((r) => ({ label: label(r.month), value: r.count }))} unit={c.unitCenters} color="var(--v3)" />
                </ChartCard>
              </div>
            </Section>

            <Section title={o.explore}>
              <p className="-mt-1 mb-3 text-sm text-muted">{o.exploreSub}</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {([['/platform/revenue', 'wallet', L.nav.revenue], ['/platform/growth', 'chart', L.nav.growth], ['/platform/usage', 'users', L.nav.usage], ['/platform/renewals', 'clock', L.nav.renewals], ['/platform/payments', 'file', L.nav.payments]] as [string, IconName, string][]).map(([href, icon, name]) => (
                  <Link key={href} href={href} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-sm font-medium hover:border-accent/50 hover:text-accent"><Icon name={icon} className="h-4 w-4" />{name}<Icon name="chevron" className="ml-auto h-4 w-4 text-muted" /></Link>
                ))}
              </div>
            </Section>
          </>
        );
      }}
    </AnalyticsPage>
  );
}
