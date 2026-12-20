import React, { useMemo, useState } from 'react';
import { BarChart3, Coins, Layers, ShoppingBag, TrendingUp } from 'lucide-react';
import type { MarketOverviewResponse } from '../types/api';
import { formatPercent, formatTon, haptic } from '../utils/format';
import { useI18n } from '../i18n';

interface MarketOverviewPanelProps {
  data: MarketOverviewResponse | null;
  loading: boolean;
  selectedMarkets: string[];
  onToggleMarket: (market: string) => void;
  onResetMarkets: () => void;
}

const MARKETS = [
  { key: 'portals', label: 'Portals' },
  { key: 'mrkt', label: 'MRKT' },
  { key: 'tonnel', label: 'Tonnel' },
  { key: 'getgems', label: 'Getgems' },
  { key: 'fragment', label: 'Fragment' },
];

// Harmonious TON Blue shades when "All" is active; when a specific market is clicked -> active = #0098EA, others = #CBD5E1
const ALL_MODE_SHADES: Record<string, string> = {
  portals: '#0098EA',
  mrkt: '#0077C8',
  tonnel: '#38BDF8',
  getgems: '#60A5FA',
  fragment: '#93C5FD',
};

function fmtCompact(n: number, lang: string): string {
  const numLocale = lang === 'en' ? 'en-US' : lang === 'ru' ? 'ru-RU' : 'uk-UA';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}${lang === 'en' ? 'M' : ' млн'}`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}${lang === 'en' ? 'K' : lang === 'ru' ? ' тыс.' : ' тис.'}`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}${lang === 'en' ? 'K' : lang === 'ru' ? ' тыс.' : ' тис.'}`;
  return n.toLocaleString(numLocale);
}

export const MarketOverviewPanel: React.FC<MarketOverviewPanelProps> = ({
  data,
  loading,
  selectedMarkets,
  onToggleMarket,
  onResetMarkets,
}) => {
  const { lang } = useI18n();
  const L = (ua: string, ru: string, en: string) => (lang === 'en' ? en : lang === 'ru' ? ru : ua);
  const numLocale = lang === 'en' ? 'en-US' : lang === 'ru' ? 'ru-RU' : 'uk-UA';
  const [volPeriod, setVolPeriod] = useState<'24h' | '7d' | '30d'>('24h');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const isFiltered = selectedMarkets.length > 0 && selectedMarkets.length < MARKETS.length;

  const getSegmentColor = (mkt: string) => {
    if (!isFiltered) return ALL_MODE_SHADES[mkt] || '#0098EA';
    return selectedMarkets.includes(mkt) ? '#0098EA' : '#CBD5E1';
  };

  const dailySeries = data?.daily_series || [];
  const maxDayTotal = useMemo(
    () => Math.max(1, ...dailySeries.map((d) => d.total_ton)),
    [dailySeries],
  );

  const periodVolMap = data?.volume_by_market?.[volPeriod] || {};
  const displayedVolume = useMemo(() => {
    if (!data) return 0;
    if (!isFiltered) {
      return volPeriod === '24h' ? data.volume_24h : volPeriod === '7d' ? data.volume_7d : data.volume_30d;
    }
    return selectedMarkets.reduce((acc, m) => acc + (periodVolMap[m] || 0), 0);
  }, [data, isFiltered, volPeriod, selectedMarkets, periodVolMap]);

  const displayedSales = useMemo(() => {
    if (!data) return 0;
    const baseSales = volPeriod === '24h' ? data.sales_24h : volPeriod === '7d' ? data.sales_7d : data.sales_30d;
    if (!isFiltered) return baseSales;
    const totalVol = volPeriod === '24h' ? data.volume_24h : volPeriod === '7d' ? data.volume_7d : data.volume_30d;
    const ratio = totalVol > 0 ? displayedVolume / totalVol : 0;
    return Math.round(baseSales * ratio);
  }, [data, isFiltered, volPeriod, displayedVolume]);

  if (loading && !data) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="ton-card rounded-2xl p-4 h-32 animate-pulse bg-white" />
        ))}
      </div>
    );
  }

  if (!data) return null;

  const hoveredDay = hoveredIdx !== null ? dailySeries[hoveredIdx] : null;
  const total30dFiltered = dailySeries.reduce((acc, d) => {
    if (!isFiltered) return acc + d.total_ton;
    return acc + selectedMarkets.reduce((s, m) => s + (d.by_market[m] || 0), 0);
  }, 0);

  return (
    <div className="space-y-3">
      {/* Interactive Global Market Filter Pills (2x3 Grid on mobile, single row on desktop) */}
      <div className="ton-card rounded-2xl p-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
            <BarChart3 className="w-3.5 h-3.5 text-[#0098EA]" />
          </span>
          <span className="font-display text-[13.5px] font-extrabold text-[#0B1120]">
            {L('Статистика ринку подарунків Telegram', 'Статистика рынка подарков Telegram', 'Telegram Gifts Market Stats')}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              haptic('light');
              onResetMarkets();
            }}
            className={`h-8 sm:h-7 px-2.5 rounded-lg text-[11px] font-extrabold border inline-flex items-center justify-center transition-colors cursor-pointer ${
              !isFiltered
                ? 'bg-[#0098EA] text-white border-[#0098EA]'
                : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0] hover:border-[#BAE3FC]'
            }`}
          >
            {L('Всі маркети', 'Все маркеты', 'All markets')}
          </button>
          {MARKETS.map((m) => {
            const active = isFiltered ? selectedMarkets.includes(m.key) : false;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => {
                  haptic('light');
                  onToggleMarket(m.key);
                }}
                className={`h-8 sm:h-7 px-2.5 rounded-lg text-[11px] font-bold border inline-flex items-center justify-center sm:justify-start gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0098EA] text-white border-[#0098EA]'
                    : isFiltered
                      ? 'bg-[#F1F5F9] text-[#94A3B8] border-[#E2E8F0]'
                      : 'bg-white text-[#0B1120] border-[#E2E8F0] hover:border-[#BAE3FC]'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: active ? '#FFFFFF' : getSegmentColor(m.key) }}
                />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4 Market KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* 1. Market Cap */}
        <div className="ton-card rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-[2.5px] bg-gradient-to-r from-[#0098EA] to-[#BAE3FC]" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
                <Coins className="w-3.5 h-3.5 text-[#0098EA]" />
              </span>
              <p className="text-[11px] font-bold text-[#64748B] leading-tight">
                {L('Капіталізація всіх колекцій', 'Капитализация всех коллекций', 'Total Market Cap')}
              </p>
            </div>
          </div>

          <div className="space-y-2 tabular-nums">
            <p className="font-display text-[23px] font-extrabold text-[#0B1120] leading-none tracking-tight">
              {fmtCompact(data.market_cap_ton, lang)}{' '}
              <span className="text-xs font-extrabold text-[#0098EA]">TON</span>
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#E8F5FE] border border-[#BAE3FC] text-[10.5px] font-extrabold text-[#0077C8]">
                {formatPercent(data.mcap_change_24h)} {L('за добу', 'за сутки', '24h')}
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0] text-[10.5px] font-bold text-[#334155]">
                {formatPercent(data.mcap_change_7d)} {L('за тиждень', 'за неделю', '7d')}
              </span>
            </div>
          </div>

          <div className="border-t border-[#F1F5F9] pt-2 flex items-center justify-between text-[11px] tabular-nums">
            <span className="font-semibold text-[#64748B]">{L('Еквівалент USD', 'Эквивалент USD', 'USD Equivalent')}</span>
            <span className="font-extrabold text-[#334155]">
              ≈ ${fmtCompact(data.market_cap_usd, lang)}
            </span>
          </div>
        </div>

        {/* 2. On Sale + Market Bar */}
        <div className="ton-card rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-[2.5px] bg-gradient-to-r from-[#0098EA] to-[#BAE3FC]" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
                <ShoppingBag className="w-3.5 h-3.5 text-[#0098EA]" />
              </span>
              <p className="text-[11px] font-bold text-[#64748B] truncate">{L('На продажі', 'В продаже', 'On Sale')}</p>
            </div>
            <span className="px-2 py-0.5 rounded-lg bg-[#E8F5FE] border border-[#BAE3FC] text-[#0077C8] text-[10.5px] font-extrabold tabular-nums shrink-0">
              {data.listed_percent}%
            </span>
          </div>

          <div className="tabular-nums">
            <p className="font-display text-[23px] font-extrabold text-[#0B1120] leading-none tracking-tight">
              {data.total_listed.toLocaleString(numLocale)}
            </p>
            <p className="text-[11px] font-semibold text-[#64748B] mt-1">
              {L(
                `із ${fmtCompact(data.upgraded, lang)} покращених`,
                `из ${fmtCompact(data.upgraded, lang)} улучшенных`,
                `of ${fmtCompact(data.upgraded, lang)} upgraded`,
              )}
            </p>
          </div>

          {/* Interactive Stacked Market Bar */}
          <div className="border-t border-[#F1F5F9] pt-2 space-y-1.5">
            <div className="w-full h-2 rounded-full overflow-hidden flex gap-0.5 bg-[#F1F5F9]">
              {MARKETS.map((m) => {
                const cnt = data.listed_by_market[m.key] || 0;
                const pct = data.total_listed > 0 ? (cnt / data.total_listed) * 100 : 20;
                return (
                  <button
                    key={m.key}
                    type="button"
                    title={`${m.label}: ${fmtCompact(cnt, lang)}`}
                    onClick={() => onToggleMarket(m.key)}
                    style={{ width: `${pct}%`, backgroundColor: getSegmentColor(m.key) }}
                    className="h-full transition-colors cursor-pointer"
                  />
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[9.5px] font-bold tabular-nums">
              {MARKETS.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => onToggleMarket(m.key)}
                  className={`inline-flex items-center gap-1 cursor-pointer ${
                    isFiltered && !selectedMarkets.includes(m.key)
                      ? 'text-[#94A3B8]'
                      : 'text-[#334155]'
                  }`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: getSegmentColor(m.key) }}
                  />
                  <span>
                    {m.label} {fmtCompact(data.listed_by_market[m.key] || 0, lang)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 3. Sales Volume (24h / 7d / 30d) */}
        <div className="ton-card rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-[2.5px] bg-gradient-to-r from-[#0098EA] to-[#BAE3FC]" />
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
                <TrendingUp className="w-3.5 h-3.5 text-[#0098EA]" />
              </span>
              <p className="text-[11px] font-bold text-[#64748B] truncate">{L("Об'єм продажів", 'Объём продаж', 'Sales Volume')}</p>
            </div>
            <div className="inline-flex bg-[#F4F7FB] rounded-lg p-0.5 border border-[#E2E8F0] shrink-0">
              {(
                [
                  ['24h', L('Доба', 'Сутки', '24h')],
                  ['7d', L('7д', '7д', '7d')],
                  ['30d', L('30д', '30д', '30d')],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setVolPeriod(k)}
                  className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-extrabold cursor-pointer transition-colors ${
                    volPeriod === k ? 'bg-[#0098EA] text-white' : 'text-[#64748B] hover:text-[#0B1120]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="tabular-nums">
            <p className="font-display text-[23px] font-extrabold text-[#0B1120] leading-none tracking-tight">
              {fmtCompact(displayedVolume, lang)}{' '}
              <span className="text-xs font-extrabold text-[#0098EA]">TON</span>
            </p>
            <p className="text-[11px] font-semibold text-[#64748B] mt-1">
              {displayedSales.toLocaleString(numLocale)} {L('продажів', 'продаж', 'sales')}
            </p>
          </div>

          <div className="border-t border-[#F1F5F9] pt-2 space-y-1.5">
            <div className="w-full h-2 rounded-full overflow-hidden flex gap-0.5 bg-[#F1F5F9]">
              {MARKETS.map((m) => {
                const pct = data.market_shares[m.key] || 20;
                return (
                  <button
                    key={m.key}
                    type="button"
                    title={`${m.label}: ${pct}%`}
                    onClick={() => onToggleMarket(m.key)}
                    style={{ width: `${pct}%`, backgroundColor: getSegmentColor(m.key) }}
                    className="h-full transition-colors cursor-pointer"
                  />
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[10px] font-semibold text-[#64748B]">
              <span>{L('Частка маркетів', 'Доля маркетов', 'Market Share')}</span>
              <span className="text-[#0077C8] font-bold">
                {isFiltered
                  ? L(`${selectedMarkets.length} обрано`, `${selectedMarkets.length} выбрано`, `${selectedMarkets.length} selected`)
                  : L('Усі 5 маркетів', 'Все 5 маркетов', 'All 5 markets')}
              </span>
            </div>
          </div>
        </div>

        {/* 4. Gifts Minted / Burned */}
        <div className="ton-card rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-[2.5px] bg-gradient-to-r from-[#0098EA] to-[#BAE3FC]" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
                <Layers className="w-3.5 h-3.5 text-[#0098EA]" />
              </span>
              <p className="text-[11px] font-bold text-[#64748B] truncate">{L('Подарунків випущено', 'Подарков выпущено', 'Gifts Minted')}</p>
            </div>
          </div>

          <p className="font-display text-[23px] font-extrabold text-[#0B1120] tabular-nums leading-none tracking-tight">
            {fmtCompact(data.total_minted, lang)}
          </p>

          <div className="border-t border-[#F1F5F9] divide-y divide-[#F1F5F9] text-[10.5px] tabular-nums">
            <div className="flex items-center justify-between py-1">
              <span className="font-semibold text-[#64748B]">{L('Існують зараз', 'Существуют сейчас', 'Existing Now')}</span>
              <span className="font-extrabold text-[#0B1120]">{fmtCompact(data.alive_now, lang)}</span>
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="font-semibold text-[#64748B]">{L('Спалено всього', 'Сожжено всего', 'Total Burned')}</span>
              <span className="font-extrabold text-[#0077C8]">{fmtCompact(data.burned_total, lang)}</span>
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="font-semibold text-[#64748B]">{L('Спалено за добу', 'Сожжено за сутки', 'Burned 24h')}</span>
              <span className="font-extrabold text-[#0B1120]">{data.burned_24h}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 30-Day Stacked Daily Volume Bar Chart (Click Market = Blue, Others = Grey) */}
      <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-[13.5px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-[#0098EA]" />
              {L("Об'єм продажів за 30 днів по маркетах", 'Объём продаж за 30 дней по маркетам', '30-Day Sales Volume by Market')}
            </h3>
            <p className="text-[11px] font-semibold text-[#64748B] tabular-nums">
              {fmtCompact(total30dFiltered, lang)} TON ·{' '}
              {isFiltered
                ? L(
                    `Обрано: ${selectedMarkets.map((m) => m.toUpperCase()).join(', ')}`,
                    `Выбрано: ${selectedMarkets.map((m) => m.toUpperCase()).join(', ')}`,
                    `Selected: ${selectedMarkets.map((m) => m.toUpperCase()).join(', ')}`,
                  )
                : L(
                    'Усі 5 маркетів (натисніть на маркет, щоб виділити)',
                    'Все 5 маркетов (нажмите на маркет, чтобы выделить)',
                    'All 5 markets (click a market to highlight)',
                  )}
            </p>
          </div>
          {hoveredDay && (
            <div className="px-2.5 py-1 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] text-[11px] font-extrabold text-[#0077C8] tabular-nums">
              {hoveredDay.label}: {formatTon(hoveredDay.total_ton, 0)} TON ({hoveredDay.sales_count} {L('угод', 'сделок', 'deals')})
            </div>
          )}
        </div>

        {/* Stacked Bar Chart */}
        <div className="h-36 sm:h-44 flex items-end gap-1 pt-2 px-0.5">
          {dailySeries.map((day, idx) => {
            const heightPct = Math.max(6, (day.total_ton / maxDayTotal) * 100);
            return (
              <div
                key={day.date}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="flex-1 h-full flex flex-col justify-end items-center group cursor-pointer"
              >
                <div
                  style={{ height: `${heightPct}%` }}
                  className="w-full rounded-t-md overflow-hidden flex flex-col-reverse transition-opacity group-hover:opacity-90"
                >
                  {MARKETS.map((m) => {
                    const mVal = day.by_market[m.key] || 0;
                    const segPct = day.total_ton > 0 ? (mVal / day.total_ton) * 100 : 0;
                    return (
                      <div
                        key={m.key}
                        onClick={() => onToggleMarket(m.key)}
                        style={{
                          height: `${segPct}%`,
                          backgroundColor: getSegmentColor(m.key),
                        }}
                        className="w-full transition-colors duration-200"
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[10px] font-semibold text-[#64748B] px-0.5 tabular-nums">
          <span>{dailySeries[0]?.label}</span>
          <span>{dailySeries[Math.floor(dailySeries.length / 2)]?.label}</span>
          <span>{dailySeries[dailySeries.length - 1]?.label}</span>
        </div>
      </section>
    </div>
  );
};
