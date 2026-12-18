// Charts. Rules: one y-axis per chart (spend and leads get their own charts, sharing dates),
// thin marks, hairline grid, tooltips on hover, and a table view for every chart.
import { useState } from 'react';
import { ResponsiveContainer, ComposedChart, BarChart, Bar, Area, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { Table2, BarChart3 } from 'lucide-react';
import { fmtMoney, fmtInt, fmtCost, fmtDateShort, fmtDate, fmtMoneyCompact, fmtCompact } from '@shared/format.js';
import { cpl as cplOf } from '@shared/metrics.js';
import { Segmented, Empty } from './ui.jsx';

const C = { spend: '#1A8A6A', leads: '#E2681F', grid: '#E8EEEB', axis: '#C2CCC8', text: '#5F6F69' };
const tick = { fontSize: 11.5, fill: C.text };

function DailyTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="t">{fmtDate(label)}</div>
      <div className="r"><span><i className="sw" style={{ background: C.spend }} />Spend</span><b>{fmtMoney(d.spend)}</b></div>
      <div className="r"><span><i className="sw" style={{ background: C.leads }} />Leads</span><b>{fmtInt(d.leads)}</b></div>
      <div className="r"><span>Cost per lead</span><b>{fmtCost(cplOf(d.spend, d.leads))}</b></div>
    </div>
  );
}

export function ViewToggle({ value, onChange }) {
  return (
    <Segmented label="Chart or table" value={value} onChange={onChange} options={[{ id: 'chart', label: 'Chart', icon: BarChart3 }, { id: 'table', label: 'Table', icon: Table2 }]} />
  );
}

/** Daily spend (top) and daily leads (bottom), sharing the date axis and the hover. */
export function DailySpendLeads({ data, view = 'chart', height = 150 }) {
  if (!data?.length) return <Empty title="No data for these dates">Add ad results or import a CSV to see the daily trend.</Empty>;
  const totalSpend = data.reduce((s, d) => s + d.spend, 0);
  const totalLeads = data.reduce((s, d) => s + d.leads, 0);
  if (view === 'table') {
    return (
      <div className="table-wrap" style={{ maxHeight: 360 }}>
        <table className="table table-compact">
          <thead><tr><th>Date</th><th className="num">Spend</th><th className="num">Leads</th><th className="num">CPL</th></tr></thead>
          <tbody>
            {[...data].reverse().map((d) => (
              <tr key={d.date}><td>{fmtDate(d.date)}</td><td className="num">{fmtMoney(d.spend)}</td><td className="num">{fmtInt(d.leads)}</td><td className="num">{fmtCost(cplOf(d.spend, d.leads))}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  const many = data.length > 45;
  const xProps = { dataKey: 'date', tickFormatter: fmtDateShort, tick, tickLine: false, axisLine: { stroke: C.axis }, minTickGap: 24 };
  const yProps = { tick, tickLine: false, axisLine: false, width: 52 };
  return (
    <div data-testid="daily-chart">
      <div className="chart-title-row"><span className="t"><i className="sw" style={{ background: C.spend }} />Daily spend</span><span className="v">Total {fmtMoney(totalSpend)}</span></div>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={data} syncId="daily" margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.spend} stopOpacity={0.22} /><stop offset="100%" stopColor={C.spend} stopOpacity={0.02} /></linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis {...xProps} hide />
          <YAxis {...yProps} tickFormatter={(v) => fmtMoneyCompact(v)} />
          <Tooltip content={<DailyTooltip />} cursor={{ stroke: C.axis, strokeWidth: 1 }} />
          <Area type="monotone" dataKey="spend" stroke={C.spend} strokeWidth={2} fill="url(#spendFill)" dot={false} activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
      <div className="chart-title-row" style={{ marginTop: 10 }}><span className="t"><i className="sw" style={{ background: C.leads }} />Daily leads</span><span className="v">Total {fmtInt(totalLeads)}</span></div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} syncId="daily" margin={{ top: 6, right: 8, bottom: 0, left: 0 }} barCategoryGap={many ? 1 : '22%'}>
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis {...xProps} />
          <YAxis {...yProps} allowDecimals={false} tickFormatter={(v) => fmtCompact(v)} />
          <Tooltip content={<DailyTooltip />} cursor={{ fill: 'rgba(15,26,23,0.04)' }} />
          <Bar dataKey="leads" fill={C.leads} radius={many ? [2, 2, 0, 0] : [4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Ranked horizontal bars (top 5). One colour; value printed at the end of each bar. */
export function RankedBars({ items, valueKey, format = fmtMoney, color = C.spend, labelKey = 'name', subKey, emptyText = 'No data', testId, renderSub }) {
  if (!items?.length) return <Empty title={emptyText} />;
  const vals = items.map((i) => i[valueKey] || 0);
  const max = Math.max(...vals, 0) || 1;
  return (
    <div className="rank-list" data-testid={testId}>
      {items.map((it, idx) => {
        const v = it[valueKey];
        const w = v === null || v === undefined ? 0 : Math.max(2, (v / max) * 100);
        return (
          <div key={it.id ?? idx} className="rank-row" title={`${it[labelKey]}: ${format(v)}`}>
            <div className="top">
              <span className="name"><span className="rank-n">{idx + 1}</span>{it[labelKey]}{(renderSub || subKey) && <small> · {renderSub ? renderSub(it) : it[subKey]}</small>}</span>
              <span className="val">{format(v)}</span>
            </div>
            <div className="rank-track"><div className="rank-bar" style={{ width: `${w}%`, background: color }} /></div>
          </div>
        );
      })}
    </div>
  );
}

export function RankedTable({ items, columns }) {
  return (
    <div className="table-wrap">
      <table className="table table-compact">
        <thead><tr><th>#</th>{columns.map((c) => <th key={c.key} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={it.id ?? i}><td>{i + 1}</td>{columns.map((c) => <td key={c.key} className={c.num ? 'num' : ''}>{c.format ? c.format(it[c.key], it) : it[c.key]}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Card with a title and a chart/table switch. */
export function ChartCard({ title, sub, children, actions, testId }) {
  const [view, setView] = useState('chart');
  return (
    <div className="card chart-card" data-testid={testId}>
      <div className="card-head">
        <div><h3>{title}</h3>{sub && <div className="sub">{sub}</div>}</div>
        <div className="row">{actions}<ViewToggle value={view} onChange={setView} /></div>
      </div>
      <div className="card-body">{children(view)}</div>
    </div>
  );
}
