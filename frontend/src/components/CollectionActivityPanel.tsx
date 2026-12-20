import React, { useMemo, useState } from 'react';
import { Activity, Check } from 'lucide-react';
import type { CollectionActivityResponse } from '../types/api';
import { formatPercent, formatTon, getMarketMeta, haptic } from '../utils/format';
import { useI18n } from '../i18n';

interface CollectionActivityPanelProps {
  data: CollectionActivityResponse | null;
  loading: boolean;
  timeframe: '24h' | '7d' | '30d';
  onChangeTimeframe: (tf: '24h' | '7d' | '30d') => void;
  selectedMarkets: string[];
  onInspectGift: (shortName: string, number: number) => void;
}

export const CollectionActivityPanel: React.FC<CollectionActivityPanelProps> = ({
  data,
  loading,
  timeframe,
  onChangeTimeframe,
  selectedMarkets,
  onInspectGift,
}) => {
  const { lang } = useI18n();
  const L = (ua: string, ru: string, en: string) => (lang === 'en' ? en : lang === 'ru' ? ru : ua);
  const numLocale = lang === 'en' ? 'en-US' : lang === 'ru' ? 'ru-RU' : 'uk-UA';
  const [chartMode, setChartMode] = useState<'sales' | 'floor'>('sales');
  const [showSalesFeed, setShowSalesFeed] = useState(true);
  const [showListingsFeed, setShowListingsFeed] = useState(false);
  const [hoveredDot, setHoveredDot] = useState<number | null>(null);
  const [hoveredFloorIdx, setHoveredFloorIdx] = useState<number | null>(null);

  const isFiltered = selectedMarkets.length > 0 && selectedMarkets.length < 5;

  const salesPoints = data?.scatter_sales || [];

  const scatterGeom = useMemo(() => {
    if (salesPoints.length === 0) return null;
    const W = 560;
    const H = 190;
    const padX = 36;
    const padY = 16;
    const prices = salesPoints.map((s) => s.price);
    const sortedPrices = [...prices].sort((a, b) => a - b);
    // Cap outliers at 92nd percentile so scatter dots stay readable (matches GiftSniper chart)
    const p92 = sortedPrices[Math.min(sortedPrices.length - 1, Math.floor(sortedPrices.length * 0.92))] || Math.max(...prices);
    const minP = Math.max(0, Math.min(...prices) * 0.88);
    const maxP = Math.max(minP + 1, p92 * 1.15);

    const tsList = salesPoints.map((s) => s.ts);
    const minTs = Math.min(...tsList);
    const maxTs = Math.max(...tsList, minTs + 60);

    const dots = salesPoints.map((s, idx) => {
      const clampedP = Math.min(s.price, maxP);
      const isOutlier = s.price > maxP;
      const x = padX + ((s.ts - minTs) / Math.max(1, maxTs - minTs)) * (W - padX * 2);
      const y = H - padY - ((clampedP - minP) / Math.max(0.01, maxP - minP)) * (H - padY * 2);
      const highlighted = !isFiltered || selectedMarkets.includes(s.market);
      return { ...s, idx, x, y, isOutlier, highlighted };
    });

    // Build 18-bucket floor trend line & volume histogram
    const buckets = 18;
    const bucketFloorPts: Array<{ x: number; y: number; price: number; count: number }> = [];
    const volBars: Array<{ x: number; h: number; count: number }> = [];
    const span = Math.max(1, maxTs - minTs);
    let maxCount = 1;
    const rawBuckets: Array<{ minPrice: number | null; count: number }> = [];
    for (let b = 0; b < buckets; b++) {
      const bStart = minTs + (b / buckets) * span;
      const bEnd = minTs + ((b + 1) / buckets) * span;
      const inB = salesPoints.filter((s) => s.ts >= bStart && s.ts <= bEnd);
      maxCount = Math.max(maxCount, inB.length);
      rawBuckets.push({
        minPrice: inB.length > 0 ? Math.min(...inB.map((s) => s.price)) : null,
        count: inB.length,
      });
    }
    let lastKnownFloor = sortedPrices[0] || minP;
    rawBuckets.forEach((rb, b) => {
      const bx = padX + ((b + 0.5) / buckets) * (W - padX * 2);
      if (rb.minPrice !== null) lastKnownFloor = Math.min(rb.minPrice, maxP);
      const by = H - padY - ((lastKnownFloor - minP) / Math.max(0.01, maxP - minP)) * (H - padY * 2);
      bucketFloorPts.push({ x: bx, y: by, price: lastKnownFloor, count: rb.count });
      volBars.push({ x: bx, h: (rb.count / maxCount) * 26, count: rb.count });
    });

    const floorPolyline = bucketFloorPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const yTicks = [minP, (minP + maxP) / 2, maxP].map((val) => ({
      val,
      y: H - padY - ((val - minP) / Math.max(0.01, maxP - minP)) * (H - padY * 2),
    }));

    return { W, H, dots, bucketFloorPts, floorPolyline, volBars, yTicks };
  }, [salesPoints, isFiltered, selectedMarkets]);

  if (loading && !data) {
    return <div className="ton-card rounded-2xl p-6 h-64 animate-pulse bg-white" />;
  }
  if (!data) return null;

  const col = data.collection;
  const activeDot = chartMode === 'sales' && hoveredDot !== null && scatterGeom ? scatterGeom.dots[hoveredDot] : null;
  const activeFloorPt =
    chartMode === 'floor' && hoveredFloorIdx !== null && scatterGeom
      ? scatterGeom.bucketFloorPts[hoveredFloorIdx]
      : null;

  const rawFeedRows = [
    ...(showSalesFeed
      ? data.activity_sales.map((s) => ({
          kind: 'sale' as const,
          n: s.n,
          model: s.model,
          market: s.market,
          price: s.price,
          time_ago: s.time_ago,
          ts: s.ts,
          photo_url: s.photo_url,
        }))
      : []),
    ...(showListingsFeed
      ? data.activity_listings.map((l) => ({
          kind: 'listing' as const,
          n: l.n,
          model: l.model,
          market: l.market,
          price: l.price,
          time_ago: l.time_ago,
          ts: l.ts,
          photo_url: l.photo_url,
        }))
      : []),
  ].sort((a, b) => b.ts - a.ts);

  // Deduplicate rows by kind + gift number + price + market
  const seenFeedKeys = new Set<string>();
  const feedRows = rawFeedRows
    .filter((row) => {
      const k = `${row.kind}:${row.n}:${row.price}:${row.market}`;
      if (seenFeedKeys.has(k)) return false;
      seenFeedKeys.add(k);
      return true;
    })
    .slice(0, 30);

  return (
    <div className="space-y-3">
      {/* Extended Collection Overview KPIs (Supply / Burned / Crafted / Floor / Volume / Owners) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="ton-card rounded-2xl p-3.5 grid grid-cols-3 gap-2.5 tabular-nums">
          <div>
            <p className="text-[15px] font-extrabold text-[#0B1120]">{col.supply.toLocaleString(numLocale)}</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('випущено', 'выпущено', 'minted')}</p>
          </div>
          <div>
            <p className="text-[15px] font-extrabold text-[#0098EA]">{col.crafted.toLocaleString(numLocale)}</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('скрафчено', 'скрафчено', 'crafted')}</p>
          </div>
          <div>
            <p className="text-[15px] font-extrabold text-[#0B1120]">{col.upgraded.toLocaleString(numLocale)}</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('покращено', 'улучшено', 'upgraded')}</p>
          </div>
          <div>
            <p className="text-[15px] font-extrabold text-[#0B1120]">{col.alive.toLocaleString(numLocale)}</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('актуально', 'актуально', 'active')}</p>
          </div>
          <div>
            <p className="text-[15px] font-extrabold text-[#334155]">{col.burned.toLocaleString(numLocale)}</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('спалено', 'сожжено', 'burned')}</p>
          </div>
          <div>
            <p className="text-[15px] font-extrabold text-[#64748B]">{col.not_upgraded.toLocaleString(numLocale)}</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('не покращено', 'не улучшено', 'not upgraded')}</p>
          </div>
        </div>

        <div className="ton-card rounded-2xl p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
          <div>
            <p className="text-[15px] font-extrabold text-[#0098EA]">{formatTon(col.floor)} TON</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('флор', 'флор', 'floor')}</p>
          </div>
          <div>
            <p className="text-[15px] font-extrabold text-[#0077C8]">{formatPercent(col.floor_change_24h)}</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('1Д флор %', '1Д флор %', '1D floor %')}</p>
          </div>
          <div>
            <p className="text-[15px] font-extrabold text-[#0B1120]">{formatTon(col.volume_24h, 0)} TON</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L("об'єм за добу", 'объём за сутки', '24h volume')}</p>
          </div>
          <div>
            <p className="text-[15px] font-extrabold text-[#0B1120]">
              {col.listed.toLocaleString(numLocale)}{' '}
              <span className="text-[10px] text-[#64748B]">({col.listed_percent}%)</span>
            </p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('на продажі', 'в продаже', 'on sale')}</p>
          </div>
          <div>
            <p className="text-[14px] font-extrabold text-[#0B1120]">{formatTon(col.best_offer)} TON</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('кращий офер', 'лучший оффер', 'best offer')}</p>
          </div>
          <div>
            <p className="text-[14px] font-extrabold text-[#0B1120]">{col.sales_24h}</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('продажів 24г', 'продаж 24ч', '24h sales')}</p>
          </div>
          <div>
            <p className="text-[14px] font-extrabold text-[#0B1120]">{formatTon(col.volume_7d, 0)} TON</p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L("об'єм за 7д", 'объём за 7д', '7d volume')}</p>
          </div>
          <div>
            <p className="text-[14px] font-extrabold text-[#0B1120]">
              {col.owners.toLocaleString(numLocale)}{' '}
              <span className="text-[10px] text-[#64748B]">({col.owners_percent}%)</span>
            </p>
            <p className="text-[10px] font-semibold text-[#64748B]">{L('власників', 'владельцев', 'owners')}</p>
          </div>
        </div>
      </div>

      {/* Sales Scatter Plot + Live Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Scatter Chart */}
        <section className="lg:col-span-7 ton-card rounded-2xl p-3.5 sm:p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex bg-[#F4F7FB] p-0.5 rounded-xl border border-[#E2E8F0]">
              {(
                [
                  ['sales', L('Продажі', 'Продажи', 'Sales')],
                  ['floor', L('Флор', 'Флор', 'Floor')],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    haptic('light');
                    setHoveredDot(null);
                    setHoveredFloorIdx(null);
                    setChartMode(m);
                  }}
                  className={`px-3 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                    chartMode === m ? 'bg-[#0098EA] text-white' : 'text-[#334155]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="inline-flex bg-[#F4F7FB] p-0.5 rounded-xl border border-[#E2E8F0]">
              {(
                [
                  ['24h', L('24г', '24ч', '24h')],
                  ['7d', L('7 днів', '7 дней', '7d')],
                  ['30d', L('30 днів', '30 дней', '30d')],
                ] as const
              ).map(([tf, lbl]) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => {
                    haptic('light');
                    onChangeTimeframe(tf);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                    timeframe === tf ? 'bg-white text-[#0077C8] shadow-2xs' : 'text-[#64748B]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Fixed-height info bar (h-9) so hovering NEVER shifts or twitches the chart! */}
          <div className="h-9 px-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2 text-[11px] tabular-nums overflow-hidden">
            {activeDot ? (
              <>
                <span className="truncate font-extrabold text-[#0077C8]">
                  #{activeDot.n} {activeDot.model || col.name} · {getMarketMeta(activeDot.market).label}
                </span>
                <span className="shrink-0 font-extrabold text-[#0098EA]">
                  {formatTon(activeDot.price)} TON · {activeDot.time_ago}
                </span>
              </>
            ) : activeFloorPt ? (
              <>
                <span className="truncate font-extrabold text-[#0077C8]">
                  {L('Флор періоду', 'Флор периода', 'Period floor')} · {col.name}
                </span>
                <span className="shrink-0 font-extrabold text-[#0098EA]">
                  {formatTon(activeFloorPt.price)} TON ({activeFloorPt.count} {L('угод', 'сделок', 'deals')})
                </span>
              </>
            ) : (
              <>
                <span className="font-semibold text-[#64748B] truncate">
                  {chartMode === 'sales'
                    ? L('Наведіть на точку, щоб побачити продажу', 'Наведите на точку, чтобы увидеть продажу', 'Hover a dot to inspect a sale')
                    : L('Динаміка флора колекції', 'Динамика флора коллекции', 'Collection floor trend')}
                </span>
                <span className="shrink-0 font-semibold text-[#64748B]">
                  <strong className="text-[#0B1120]">{data.period_sales_count}</strong> {L('угод', 'сделок', 'deals')} ·{' '}
                  <strong className="text-[#0098EA]">{formatTon(data.period_volume_ton, 0)} TON</strong>
                </span>
              </>
            )}
          </div>

          {scatterGeom ? (
            <svg
              viewBox={`0 0 ${scatterGeom.W} ${scatterGeom.H}`}
              className="w-full h-44 sm:h-52 overflow-visible select-none"
              onMouseLeave={() => {
                setHoveredDot(null);
                setHoveredFloorIdx(null);
              }}
            >
              {/* Horizontal Grid + Y Labels */}
              {scatterGeom.yTicks.map((t, i) => (
                <g key={i}>
                  <line
                    x1={34}
                    x2={scatterGeom.W - 10}
                    y1={t.y}
                    y2={t.y}
                    stroke="#E2E8F0"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={30}
                    y={t.y + 3}
                    textAnchor="end"
                    className="fill-[#64748B] text-[9px] font-semibold tabular-nums"
                  >
                    {formatTon(t.val, 0)}
                  </text>
                </g>
              ))}

              {/* Bottom Volume Histogram Bars */}
              {scatterGeom.volBars.map((bar, i) => (
                <rect
                  key={i}
                  x={bar.x - 6}
                  y={scatterGeom.H - 14 - bar.h}
                  width={12}
                  height={bar.h}
                  rx={2}
                  fill="#E8F5FE"
                />
              ))}

              {/* Floor Trend Polyline — ONLY shown on the "Флор" tab (separate from "Продажі"!) */}
              {chartMode === 'floor' && (
                <>
                  <polyline
                    fill="none"
                    stroke="#0098EA"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={scatterGeom.floorPolyline}
                  />
                  {scatterGeom.bucketFloorPts.map((pt, bIdx) => (
                    <g key={bIdx}>
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={hoveredFloorIdx === bIdx ? 5 : 3}
                        fill={hoveredFloorIdx === bIdx ? '#0077C8' : '#0098EA'}
                        stroke="#FFFFFF"
                        strokeWidth={1.5}
                      />
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={12}
                        fill="transparent"
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredFloorIdx(bIdx)}
                      />
                    </g>
                  ))}
                </>
              )}

              {/* Individual Real Sale Dots — ONLY shown on the "Продажі" tab (NO jagged line!) */}
              {chartMode === 'sales' &&
                scatterGeom.dots.map((d) => (
                  <g key={`${d.n}-${d.ts}-${d.idx}`}>
                    <circle
                      cx={d.x}
                      cy={d.y}
                      r={hoveredDot === d.idx ? 6 : 3.6}
                      fill={d.highlighted ? '#0098EA' : '#CBD5E1'}
                      fillOpacity={hoveredDot === d.idx ? 1 : d.highlighted ? 0.85 : 0.45}
                      stroke={hoveredDot === d.idx ? '#0B1120' : '#FFFFFF'}
                      strokeWidth={hoveredDot === d.idx ? 1.8 : 0.8}
                      pointerEvents="none"
                    />
                    <circle
                      cx={d.x}
                      cy={d.y}
                      r={10}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredDot(d.idx)}
                      onClick={() => d.n > 0 && onInspectGift(col.short_name, d.n)}
                    />
                  </g>
                ))}
            </svg>
          ) : (
            <div className="h-44 flex items-center justify-center text-xs text-[#64748B]">
              {L(
                'Немає продажів для обраного маркету за цей період',
                'Нет продаж для выбранного маркета за этот период',
                'No sales for the selected market in this period',
              )}
            </div>
          )}
        </section>

        {/* Live Activity Feed (Sales + Listings checkboxes) */}
        <section className="lg:col-span-5 ton-card rounded-2xl p-3.5 sm:p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-[13.5px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-[#0098EA]" />
              {L('Активність', 'Активность', 'Activity')}
            </h3>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSalesFeed((p) => !p)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer ${
                  showSalesFeed
                    ? 'bg-[#E8F5FE] border-[#0098EA] text-[#0077C8]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                {showSalesFeed && <Check className="w-3 h-3" />}
                <span>{L('Продажі', 'Продажи', 'Sales')}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowListingsFeed((p) => !p)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer ${
                  showListingsFeed
                    ? 'bg-[#E8F5FE] border-[#0098EA] text-[#0077C8]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                {showListingsFeed && <Check className="w-3 h-3" />}
                <span>{L('Лістинги', 'Листинги', 'Listings')}</span>
              </button>
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto space-y-1.5 pr-0.5">
            {feedRows.length === 0 ? (
              <p className="text-xs text-[#64748B] text-center py-6">
                {L(
                  'Увімкніть «Продажі» або «Лістинги», щоб бачити події',
                  'Включите «Продажи» или «Листинги», чтобы видеть события',
                  'Enable "Sales" or "Listings" to see activity',
                )}
              </p>
            ) : (
              feedRows.map((row, idx) => {
                const mMeta = getMarketMeta(row.market);
                return (
                  <button
                    key={`${row.kind}-${row.n}-${row.ts}-${idx}`}
                    type="button"
                    onClick={() => row.n > 0 && onInspectGift(col.short_name, row.n)}
                    className="w-full p-2 rounded-xl bg-[#F8FAFC] hover:bg-[#E8F5FE]/60 border border-[#E2E8F0] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={row.photo_url || '/giftkit-logo.png'}
                        alt={row.model || col.name}
                        loading="lazy"
                        className="w-9 h-9 rounded-lg object-cover bg-white border border-[#E2E8F0] shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-[11.5px] font-extrabold text-[#0B1120] truncate">
                          #{row.n} {row.model || col.name}
                        </p>
                        <p className="text-[10px] text-[#64748B] truncate">
                          {row.kind === 'sale'
                            ? L('Продаж', 'Продажа', 'Sale')
                            : L('Лістинг', 'Листинг', 'Listing')}{' '}
                          · <span className="font-bold text-[#0077C8]">{mMeta.label}</span>
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <p className="text-[12px] font-extrabold text-[#0B1120]">
                        {formatTon(row.price)} <span className="text-[#0098EA] text-[10px]">TON</span>
                      </p>
                      <p className="text-[9.5px] text-[#64748B]">{row.time_ago}</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
