import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Flame,
  Layers,
  Palette,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AnalyzedListing,
  CollectionActivityResponse,
  CollectionChartResponse,
  CollectionCraftsResponse,
  CollectionSummary,
  MarketOverviewResponse,
  TrendingBackdrop,
  XRayResponse,
} from '../types/api';
import {
  formatPercent,
  formatTon,
  getLiquidityColor,
  haptic,
} from '../utils/format';
import { PriceChart } from '../components/PriceChart';
import { NftImage } from '../components/NftImage';
import { MarketOverviewPanel } from '../components/MarketOverviewPanel';
import { CollectionActivityPanel } from '../components/CollectionActivityPanel';
import { CollectionCraftPanel } from '../components/CollectionCraftPanel';
import { useI18n } from '../i18n';

interface AnalyticsPageProps {
  collections: CollectionSummary[];
  tonUsd: number;
  focusXRayTrigger: number;
  onXRayResult: (res: XRayResponse) => void;
  onSelectListing: (item: AnalyzedListing) => void;
  onNotify: (title: string, message?: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

type SortKey =
  | 'volume_desc'
  | 'floor_desc'
  | 'change_desc'
  | 'liquidity_desc'
  | 'spread_desc';

type AnalyticsSubTab = 'market' | 'charts' | 'crafts' | 'rating';

const QUICK_XRAY_CHIPS = [
  'Eternal Rose #18718',
  'Plush Pepe #42',
  'Durov Cap #108',
  'Astral Shard #777',
];

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  collections: initialCollections,
  tonUsd: _tonUsd,
  focusXRayTrigger,
  onXRayResult,
  onSelectListing,
  onNotify,
}) => {
  const { lang, t } = useI18n();
  const L = (ua: string, ru: string, en: string) => (lang === 'en' ? en : lang === 'ru' ? ru : ua);
  const pcsLabel = L('шт', 'шт', 'pcs');
  const xrayInputRef = useRef<HTMLInputElement | null>(null);

  // X-Ray
  const [xrayQuery, setXrayQuery] = useState('');
  const [xrayLoading, setXrayLoading] = useState(false);
  const [inspectedGift, setInspectedGift] = useState<AnalyzedListing | null>(null);

  // Chart & selected collection
  const [selectedShortName, setSelectedShortName] = useState<string>(
    initialCollections[0]?.short_name || 'eternalrose',
  );
  const [timeframe, setTimeframe] = useState<'24h' | '7d' | '30d'>('7d');
  const [chartData, setChartData] = useState<CollectionChartResponse | null>(null);
  const [chartLoading, setChartLoading] = useState(true);
  const [traitTab, setTraitTab] = useState<'models' | 'backdrops' | 'symbols'>('models');

  // Collections table
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('volume_desc');
  const [collections, setCollections] = useState<CollectionSummary[]>(initialCollections);
  const [subTab, setSubTab] = useState<AnalyticsSubTab>('market');

  // Global Market Overview + Interactive Market Highlight Filter (Selected = Blue, Others = Grey)
  const [selectedAnalyticsMarkets, setSelectedAnalyticsMarkets] = useState<string[]>([]);
  const [marketOverview, setMarketOverview] = useState<MarketOverviewResponse | null>(null);
  const [marketOverviewLoading, setMarketOverviewLoading] = useState<boolean>(true);
  const [collectionActivity, setCollectionActivity] = useState<CollectionActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState<boolean>(false);
  const [collectionCrafts, setCollectionCrafts] = useState<CollectionCraftsResponse | null>(null);
  const [craftsLoading, setCraftsLoading] = useState<boolean>(false);

  const toggleAnalyticsMarket = (mkt: string) => {
    setSelectedAnalyticsMarkets((prev) =>
      prev.includes(mkt) ? prev.filter((x) => x !== mkt) : [...prev, mkt],
    );
  };

  useEffect(() => {
    let alive = true;
    setMarketOverviewLoading(true);
    api
      .getMarketOverview()
      .then((res) => {
        if (alive) setMarketOverview(res);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setMarketOverviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedShortName) return;
    let alive = true;
    const mktsParam =
      selectedAnalyticsMarkets.length > 0 && selectedAnalyticsMarkets.length < 5
        ? selectedAnalyticsMarkets.join(',')
        : undefined;
    setActivityLoading(true);
    api
      .getCollectionActivity(selectedShortName, timeframe, mktsParam)
      .then((res) => {
        if (alive) setCollectionActivity(res);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setActivityLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedShortName, timeframe, selectedAnalyticsMarkets]);

  useEffect(() => {
    if (!selectedShortName || subTab !== 'crafts') return;
    let alive = true;
    setCraftsLoading(true);
    api
      .getCollectionCrafts(selectedShortName)
      .then((res) => {
        if (alive) setCollectionCrafts(res);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setCraftsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedShortName, subTab]);

  // Backdrops catalog (80 official backdrops)
  const [selectedBackdropCol, setSelectedBackdropCol] = useState<string>('');
  const [trendingBackdrops, setTrendingBackdrops] = useState<TrendingBackdrop[]>([]);

  useEffect(() => {
    let alive = true;
    api
      .getTrends(selectedBackdropCol || undefined)
      .then((res) => {
        if (alive && res) setTrendingBackdrops(res.trending_backdrops || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [selectedBackdropCol]);

  useEffect(() => {
    if (focusXRayTrigger > 0) {
      xrayInputRef.current?.focus();
      xrayInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusXRayTrigger]);

  useEffect(() => {
    if (initialCollections.length > 0 && !selectedShortName) {
      setSelectedShortName(initialCollections[0].short_name);
    }
  }, [initialCollections, selectedShortName]);

  const fetchCollections = useCallback(async () => {
    try {
      const colRes = await api.getCollections({ search: search || undefined, sort, limit: 250 });
      const cols = colRes.collections || [];
      setCollections(cols);

      if (cols.length > 0 && !cols.some((c) => c.short_name === selectedShortName) && !search) {
        setSelectedShortName(cols[0].short_name);
      }
    } catch {
      // handled silently if initialCollections already present
    }
  }, [search, sort, selectedShortName]);

  useEffect(() => {
    fetchCollections();
  }, [fetchCollections]);

  useEffect(() => {
    if (!selectedShortName) return;
    let active = true;
    setChartLoading(true);
    api
      .getCollectionChart(selectedShortName, timeframe)
      .then((res) => {
        if (active) setChartData(res);
      })
      .catch(() => {
        if (active) setChartData(null);
      })
      .finally(() => {
        if (active) setChartLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedShortName, timeframe]);

  const handleRunXRay = async (queryOverride?: string) => {
    const q = (queryOverride ?? xrayQuery).trim();
    if (!q) {
      onNotify(
        L('Введіть назву або посилання NFT', 'Введите название или ссылку NFT', 'Enter an NFT name or link'),
        L('Наприклад: Eternal Rose #18718', 'Например: Eternal Rose #18718', 'Example: Eternal Rose #18718'),
        'warning',
      );
      return;
    }
    haptic('medium');
    setXrayQuery(q);
    setXrayLoading(true);
    try {
      const res = await api.runXRay(q);
      if (res?.item) {
        setInspectedGift(res.item);
        if (res.item.short_name) {
          setSelectedShortName(res.item.short_name);
        }
      }
      onXRayResult(res);
    } catch (err) {
      onNotify(
        L('X-Ray не знайшов цей подарунок', 'X-Ray не нашёл этот подарок', 'X-Ray could not find this gift'),
        err instanceof Error ? err.message : L('Спробуйте інший запит', 'Попробуйте другой запрос', 'Try another query'),
        'error',
      );
    } finally {
      setXrayLoading(false);
    }
  };

  const handleInspectModel = async (shortName: string, modelName: string) => {
    haptic('medium');
    setXrayLoading(true);
    try {
      const res = await api.inspectCollectionModel(shortName, modelName);
      if (res?.item) {
        setInspectedGift(res.item);
      }
      onXRayResult(res);
    } catch {
      await handleRunXRay(`${activeCol?.name || shortName} ${modelName}`);
    } finally {
      setXrayLoading(false);
    }
  };

  const activeCol = chartData?.collection;
  const rawActiveTraits = chartData?.traits?.[traitTab] || [];
  const traitAttrType =
    traitTab === 'models' ? 'model' : traitTab === 'backdrops' ? 'backdrop' : 'symbol';
  const inspectedMatchingAttr =
    inspectedGift && inspectedGift.short_name === selectedShortName
      ? inspectedGift.attributes?.find((a) => a.type === traitAttrType) || null
      : null;

  const activeTraits = React.useMemo(() => {
    if (!inspectedMatchingAttr) return rawActiveTraits;
    const pinnedName = inspectedMatchingAttr.value.toLowerCase();
    const existing = rawActiveTraits.find((t) => t.name.toLowerCase() === pinnedName);
    const pinnedItem = existing || {
      name: inspectedMatchingAttr.value,
      rarity_percent: inspectedMatchingAttr.rarity_percent,
      floor_price: inspectedMatchingAttr.trait_floor,
      supply: inspectedMatchingAttr.supply ?? 120,
    };
    const rest = rawActiveTraits.filter((t) => t.name.toLowerCase() !== pinnedName);
    return [pinnedItem, ...rest];
  }, [rawActiveTraits, inspectedMatchingAttr]);

  const collectionModels = chartData?.traits?.models || [];
  const depthList = chartData?.orderbook_depth || [];
  const maxDepthCount = Math.max(1, ...depthList.map((d) => d.count));

  return (
    <div className="space-y-4 pb-4">
      {/* Top Row: X-Ray Instant Valuator + Sub-navigation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
        <section className="lg:col-span-7 ton-card rounded-2xl p-3.5 bg-gradient-to-br from-white via-white to-[#F0F8FF] border-[#BAE3FC]">
          <div className="flex items-center gap-2 mb-2">
            <div className="w-7 h-7 rounded-xl ton-btn-primary flex items-center justify-center shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-white" />
            </div>
            <div>
              <h2 className="font-display text-[13.5px] font-extrabold text-[#0B1120] leading-tight">
                {t('analytics.xray_title')}
              </h2>
              <p className="text-[10.5px] text-[#64748B]">
                {t('analytics.xray_subtitle')}
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleRunXRay();
            }}
            className="flex gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={xrayInputRef}
                type="text"
                value={xrayQuery}
                onChange={(e) => setXrayQuery(e.target.value)}
                placeholder="Eternal Rose #18718..."
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-white border border-[#BAE3FC] text-xs font-semibold text-[#0B1120] placeholder:text-[#64748B] focus:outline-none focus:border-[#0098EA] focus:ring-2 focus:ring-[#0098EA]/15"
              />
            </div>
            <button
              type="submit"
              disabled={xrayLoading}
              className="ton-btn-primary h-10 px-4 rounded-xl text-xs font-bold shrink-0 cursor-pointer disabled:opacity-60"
            >
              {xrayLoading ? '...' : t('analytics.xray_check')}
            </button>
          </form>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar mt-2">
            {QUICK_XRAY_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleRunXRay(chip)}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-[#E8F5FE] hover:bg-[#D4ECFD] border border-[#BAE3FC] text-[#0077C8] text-[10.5px] font-bold transition-colors cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>

          {inspectedGift && (
            <div className="mt-2.5 p-2.5 rounded-xl bg-white border border-[#BAE3FC] flex items-center justify-between gap-2.5">
              <div
                onClick={() => onSelectListing(inspectedGift)}
                className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
              >
                <div className="w-11 h-11 rounded-xl overflow-hidden bg-[#F4F7FB] border border-[#E2E8F0] shrink-0">
                  <NftImage
                    src={inspectedGift.photo_url}
                    alt={inspectedGift.collection_name}
                    collectionName={inspectedGift.collection_name}
                    shortName={inspectedGift.short_name}
                    modelName={inspectedGift.attributes?.find((a) => a.type === 'model')?.value}
                    backdropName={inspectedGift.attributes?.find((a) => a.type === 'backdrop')?.value}
                    symbolName={inspectedGift.attributes?.find((a) => a.type === 'symbol')?.value}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-extrabold text-[#0B1120] truncate">
                      {inspectedGift.collection_name} #{inspectedGift.number}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#0098EA] text-white text-[10px] font-extrabold tabular-nums">
                      Fair: {formatTon(inspectedGift.fair_value)} TON
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] text-[#334155] tabular-nums mt-0.5">
                    {(inspectedGift.attributes || []).map((attr) => (
                      <span
                        key={`${attr.type}-${attr.value}`}
                        className="px-1.5 py-0.5 rounded bg-[#E8F5FE] text-[#0077C8] font-bold"
                      >
                        {attr.value}: {formatTon(attr.trait_floor)} TON
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectListing(inspectedGift)}
                  className="h-8 px-2.5 rounded-lg bg-[#E8F5FE] hover:bg-[#D4ECFD] text-[#0077C8] text-[10.5px] font-extrabold cursor-pointer"
                >
                  {t('analytics.xray_details')}
                </button>
                <button
                  type="button"
                  onClick={() => setInspectedGift(null)}
                  className="w-8 h-8 rounded-lg bg-[#F8FAFC] hover:bg-[#E2E8F0] text-[#64748B] flex items-center justify-center cursor-pointer"
                  title={L('Очистити', 'Очистить', 'Clear')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Sub-navigation inside Analytics (2x2 clean grid) */}
        <section className="lg:col-span-5 ton-card rounded-2xl p-3 flex flex-col justify-between">
          <p className="text-[11px] font-bold text-[#64748B] px-0.5 mb-2">
            {t('analytics.sections_title')}
          </p>
          <div className="grid grid-cols-2 gap-2 flex-1">
            {(
              [
                ['market', t('analytics.tab_market'), Flame],
                ['charts', t('analytics.tab_activity'), Activity],
                ['crafts', t('analytics.tab_crafts'), Sparkles],
                ['rating', t('analytics.tab_collections', { count: collections.length || 124 }), Layers],
              ] as const
            ).map(([k, label, Icon]) => {
              const active = subTab === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    haptic('light');
                    setSubTab(k);
                  }}
                  className={`py-3 px-3 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer h-full ${
                    active
                      ? 'ton-btn-primary text-white'
                      : 'bg-[#F8FAFC] text-[#0B1120] border border-[#E2E8F0] hover:border-[#BAE3FC] hover:bg-[#E8F5FE]/60'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* TAB 0: GLOBAL MARKET OVERVIEW + INTERACTIVE MARKET FILTER */}
      {subTab === 'market' && (
        <MarketOverviewPanel
          data={marketOverview}
          loading={marketOverviewLoading}
          selectedMarkets={selectedAnalyticsMarkets}
          onToggleMarket={toggleAnalyticsMarket}
          onResetMarkets={() => setSelectedAnalyticsMarkets([])}
        />
      )}

      {/* TAB 1: CHARTS, SALES SCATTER PLOT & LIVE ACTIVITY */}
      {subTab === 'charts' && (
        <div className="space-y-4">
          {/* Collection Activity, Sales Scatter Plot & Live Sales/Listings Feed */}
          <CollectionActivityPanel
            data={collectionActivity}
            loading={activityLoading}
            timeframe={timeframe}
            onChangeTimeframe={setTimeframe}
            selectedMarkets={selectedAnalyticsMarkets}
            onInspectGift={async (sn, num) => {
              try {
                const res = await api.runXRay(`${sn}-${num}`);
                if (res?.item) onXRayResult(res);
              } catch {
                onNotify(L('Не вдалося відкрити NFT', 'Не удалось открыть NFT', 'Failed to open NFT'), `${sn} #${num}`, 'warning');
              }
            }}
          />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Column: Chart + Trait Floors + Orderbook */}
          <section className="lg:col-span-7 ton-card rounded-2xl p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value={selectedShortName}
                onChange={(e) => setSelectedShortName(e.target.value)}
                className="flex-1 min-w-[180px] h-9 px-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-xs font-extrabold text-[#0B1120] focus:outline-none focus:border-[#0098EA]"
              >
                {collections.map((c) => (
                  <option key={c.short_name} value={c.short_name}>
                    {c.name} ({formatTon(c.floor_price)} TON)
                  </option>
                ))}
              </select>

              <div className="flex bg-[#F4F7FB] p-0.5 rounded-xl border border-[#E2E8F0] shrink-0">
                {(['24h', '7d', '30d'] as const).map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setTimeframe(tf)}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-extrabold transition-all cursor-pointer ${
                      timeframe === tf
                        ? 'bg-[#0098EA] text-white shadow-xs'
                        : 'text-[#64748B] hover:text-[#0B1120]'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            {/* Key Stats Strip */}
            {activeCol && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-2.5">
                  <p className="text-[10px] font-semibold text-[#64748B]">{t('analytics.floor')}</p>
                  <p className="text-[14px] font-extrabold text-[#0B1120] tabular-nums">
                    {formatTon(activeCol.floor_price)}
                  </p>
                  <p
                    className={`text-[10.5px] font-bold tabular-nums ${
                      activeCol.change_24h_percent >= 0 ? 'text-[#0098EA]' : 'text-[#334155]'
                    }`}
                  >
                    {formatPercent(activeCol.change_24h_percent)}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-2.5">
                  <p className="text-[10px] font-semibold text-[#64748B]">{t('analytics.volume_24h')}</p>
                  <p className="text-[14px] font-extrabold text-[#0B1120] tabular-nums">
                    {formatTon(activeCol.day_volume, 0)}
                  </p>
                  <p className="text-[10.5px] text-[#0098EA] font-bold">TON</p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-2.5">
                  <p className="text-[10px] font-semibold text-[#64748B]">{t('analytics.sales')}</p>
                  <p className="text-[14px] font-extrabold text-[#0B1120] tabular-nums">
                    {activeCol.sales_24h}
                  </p>
                  <p className="text-[10.5px] text-[#64748B]">{t('analytics.for_24h')}</p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-2.5">
                  <p className="text-[10px] font-semibold text-[#64748B]">{t('analytics.liquidity')}</p>
                  <p className="text-[14px] font-extrabold text-[#0098EA] tabular-nums">
                    {activeCol.liquidity_score}
                    <span className="text-[10px] text-[#64748B]">/100</span>
                  </p>
                  <div className="h-1 bg-[#E2E8F0] rounded-full mt-1 overflow-hidden">
                    <div
                      className={`h-full ${getLiquidityColor(activeCol.liquidity_score)}`}
                      style={{ width: `${activeCol.liquidity_score}%` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Thin Floor Badge */}
            {activeCol && activeCol.thin_floor_gap_percent >= 8 && (
              <div className="rounded-xl px-3 py-2 bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#0B1120]">
                  <Flame className="w-3.5 h-3.5 text-[#0098EA]" />
                  {L(
                    `Тонкий стакан: ${activeCol.thin_floor_count} лотів до +${activeCol.thin_floor_gap_percent.toFixed(1)}%`,
                    `Тонкий стакан: ${activeCol.thin_floor_count} лотов до +${activeCol.thin_floor_gap_percent.toFixed(1)}%`,
                    `Thin floor: ${activeCol.thin_floor_count} listings up to +${activeCol.thin_floor_gap_percent.toFixed(1)}%`,
                  )}
                </span>
                <span className="font-extrabold text-[#0077C8] tabular-nums">
                  {L('Спред', 'Спред', 'Spread')} {activeCol.bid_ask_spread_percent.toFixed(1)}%
                </span>
              </div>
            )}

            {/* TradingView Lightweight Chart */}
            {chartLoading ? (
              <div className="h-[240px] rounded-xl bg-[#F4F7FB] animate-pulse flex items-center justify-center text-xs font-semibold text-[#64748B]">
                {t('analytics.loading_chart')}
              </div>
            ) : chartData && chartData.points.length > 0 ? (
              <PriceChart points={chartData.points} height={240} />
            ) : (
              <div className="h-[200px] rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center text-xs text-[#64748B]">
                {t('analytics.no_chart_data')}
              </div>
            )}

            {/* Trait Floor Table — Internally Scrollable with All Models/Backdrops/Symbols */}
            {chartData && (
              <div className="pt-2 border-t border-[#F1F5F9]">
                <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                  <h3 className="text-xs font-extrabold text-[#0B1120] flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#0098EA]" />
                    {L('Флор по трейтах', 'Флор по трейтам', 'Trait Floors')}
                  </h3>
                  <div className="flex gap-1 bg-[#F4F7FB] p-0.5 rounded-lg border border-[#E2E8F0]">
                    {(
                      [
                        ['models', `${L('Моделі', 'Модели', 'Models')} (${(chartData?.traits?.models || []).length})`],
                        ['backdrops', `${L('Фони', 'Фоны', 'Backdrops')} (${(chartData?.traits?.backdrops || []).length})`],
                        ['symbols', `${L('Символи', 'Символы', 'Symbols')} (${(chartData?.traits?.symbols || []).length})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTraitTab(key)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer ${
                          traitTab === key
                            ? 'bg-white text-[#0098EA] shadow-xs'
                            : 'text-[#64748B]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="max-h-[300px] overflow-y-auto pr-1 space-y-1.5">
                  {activeTraits.map((t, idx) => {
                    const isPinned =
                      Boolean(inspectedMatchingAttr) &&
                      idx === 0 &&
                      t.name.toLowerCase() === inspectedMatchingAttr?.value.toLowerCase();
                    return (
                      <div
                        key={`${t.name}-${idx}`}
                        className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs ${
                          isPinned
                            ? 'bg-[#E8F5FE] border-[#0098EA]'
                            : 'bg-[#F8FAFC] border-[#E2E8F0]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold text-[#0B1120] truncate">{t.name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-[#E8F5FE] text-[#0077C8] text-[10px] font-bold tabular-nums shrink-0">
                            {t.rarity_percent.toFixed(1)}%
                          </span>
                          {isPinned && inspectedGift && (
                            <span className="px-1.5 py-0.5 rounded bg-[#0098EA] text-white text-[9.5px] font-extrabold shrink-0">
                              {L(`Ваш NFT #${inspectedGift.number}`, `Ваш NFT #${inspectedGift.number}`, `Your NFT #${inspectedGift.number}`)}
                            </span>
                          )}
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <span className="font-extrabold text-[#0B1120]">
                            {formatTon(t.floor_price)} TON
                          </span>
                          <span className="text-[10px] text-[#64748B] ml-1.5">
                            ({t.supply} {pcsLabel})
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Orderbook Depth */}
            {depthList.length > 0 && (
              <div className="pt-2 border-t border-[#F1F5F9]">
                <h3 className="text-xs font-extrabold text-[#0B1120] mb-2">
                  {L('Глибина стакана (Orderbook)', 'Глубина стакана (Orderbook)', 'Orderbook Depth')}
                </h3>
                <div className="space-y-1.5">
                  {depthList.slice(0, 5).map((lvl, idx) => {
                    const widthPct = Math.max(12, Math.round((lvl.count / maxDepthCount) * 100));
                    return (
                      <div
                        key={`${lvl.price}-${idx}`}
                        className="flex items-center gap-2 text-[11px] tabular-nums"
                      >
                        <span className="w-16 font-bold text-[#0B1120] shrink-0">
                          {formatTon(lvl.price)} TON
                        </span>
                        <div className="flex-1 h-4 bg-[#F1F5F9] rounded-lg overflow-hidden relative">
                          <div
                            className="h-full bg-gradient-to-r from-[#0098EA]/80 to-[#0077C8] rounded-lg"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                        <span className="w-10 text-right font-bold text-[#334155] shrink-0">
                          {lvl.count} {pcsLabel}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Right Column: Collection Models on Pure White Cards + All 80 Backdrops + Whales */}
          <div className="lg:col-span-5 space-y-4">
            <section className="ton-card rounded-2xl p-3.5 sm:p-4">
              <div className="flex items-center justify-between mb-2.5">
                <h2 className="font-display text-[13.5px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-[#0098EA]" />
                  {L('Моделі колекції', 'Модели коллекции', 'Collection Models')} {activeCol ? `· ${activeCol.name}` : ''} (
                  {collectionModels.length || collections.length})
                </h2>
                <span className="text-[10.5px] font-semibold text-[#64748B]">
                  {L('Натисніть на модель', 'Нажмите на модель', 'Tap a model')}
                </span>
              </div>

              <div className="max-h-[340px] overflow-y-auto pr-1 grid grid-cols-2 sm:grid-cols-3 gap-2">
                {collectionModels.length > 0
                  ? collectionModels.map((m, idx) => {
                      const primarySrc =
                        m.photo_url ||
                        m.fallback_photo_url ||
                        activeCol?.photo_url ||
                        `https://nft.fragment.com/gift/${selectedShortName}-${idx + 1}.medium.jpg`;
                      return (
                        <button
                          key={`${m.name}-${idx}`}
                          type="button"
                          onClick={() =>
                            handleInspectModel(activeCol?.short_name || selectedShortName, m.name)
                          }
                          className="bg-white hover:border-[#0098EA] border border-[#E2E8F0] rounded-xl p-2.5 text-left transition-colors cursor-pointer flex flex-col justify-between"
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="bg-white border border-[#F1F5F9] rounded-xl w-14 h-14 p-1 flex items-center justify-center shrink-0 overflow-hidden">
                              <img
                                src={primarySrc}
                                alt={m.name}
                                loading="lazy"
                                onError={(e) => {
                                  const img = e.currentTarget;
                                  const step = img.dataset.fallbackStep || '0';
                                  if (step === '0' && m.fallback_photo_url && img.src !== m.fallback_photo_url) {
                                    img.dataset.fallbackStep = '1';
                                    img.src = m.fallback_photo_url;
                                  } else if (step !== '2' && activeCol?.photo_url && img.src !== activeCol.photo_url) {
                                    img.dataset.fallbackStep = '2';
                                    img.src = activeCol.photo_url;
                                  }
                                }}
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] tabular-nums">
                              {m.rarity_percent.toFixed(1)}%
                            </span>
                          </div>
                          <p className="text-[12px] font-extrabold text-[#0B1120] truncate mt-1.5">
                            {m.name}
                          </p>
                          <div className="flex items-baseline justify-between gap-1 mt-0.5">
                            <span className="text-[13px] font-extrabold text-[#0098EA] tabular-nums">
                              {formatTon(m.floor_price, 1)} TON
                            </span>
                            <span className="text-[10px] font-semibold text-[#64748B] tabular-nums">
                              {m.supply} {pcsLabel}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  : collections.map((c) => (
                      <button
                        key={c.short_name}
                        type="button"
                        onClick={() => {
                          haptic('light');
                          setSelectedShortName(c.short_name);
                        }}
                        className="bg-white hover:border-[#0098EA] border border-[#E2E8F0] rounded-xl p-2.5 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="bg-white border border-[#F1F5F9] rounded-xl w-14 h-14 p-1 flex items-center justify-center shrink-0 overflow-hidden">
                            <NftImage
                              src={c.photo_url}
                              alt={c.name}
                              collectionName={c.name}
                              shortName={c.short_name}
                              className="w-full h-full object-contain"
                            />
                          </div>
                          <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] tabular-nums">
                            {formatPercent(c.change_24h_percent)}
                          </span>
                        </div>
                        <p className="text-[12px] font-extrabold text-[#0B1120] truncate mt-1.5">
                          {c.name}
                        </p>
                        <div className="flex items-baseline justify-between gap-1 mt-0.5">
                          <span className="text-[13px] font-extrabold text-[#0098EA] tabular-nums">
                            {formatTon(c.floor_price, 1)} TON
                          </span>
                          <span className="text-[10px] font-semibold text-[#64748B] tabular-nums">
                            {c.supply} {pcsLabel}
                          </span>
                        </div>
                      </button>
                    ))}
              </div>
            </section>

            {/* Фони — All 80 Backdrops + Collection Filter + Real Radial Gradients */}
            <section className="ton-card rounded-2xl p-3.5 sm:p-4">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <h3 className="font-display text-[13.5px] font-extrabold text-[#0B1120] flex items-center gap-1.5 shrink-0">
                  <Palette className="w-4 h-4 text-[#0098EA]" />
                  {L('Фони', 'Фоны', 'Backdrops')}
                </h3>
                <select
                  value={selectedBackdropCol}
                  onChange={(e) => setSelectedBackdropCol(e.target.value)}
                  className="bg-[#F4F7FB] border border-[#E2E8F0] rounded-xl text-xs font-bold text-[#0B1120] h-8 px-2.5 max-w-[210px] focus:outline-none focus:border-[#0098EA]"
                >
                  <option value="">{L('Всі колекції (80 фонів)', 'Все коллекции (80 фонов)', 'All collections (80 backdrops)')}</option>
                  {collections.map((c) => (
                    <option key={c.short_name} value={c.short_name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="max-h-[340px] overflow-y-auto pr-1 space-y-2">
                {trendingBackdrops.map((tb, idx) => {
                  const label = tb.name || tb.backdrop || 'Backdrop';
                  const swatchBg =
                    tb.center_hex && tb.edge_hex
                      ? `radial-gradient(circle, ${tb.center_hex} 0%, ${tb.edge_hex} 100%)`
                      : tb.swatch_hex || tb.color_hex || tb.hex || '#0098EA';
                  const colCount = tb.collections_count ?? tb.collection_count ?? 124;
                  return (
                    <div
                      key={`${label}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs tabular-nums"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-5 h-5 rounded-full border border-[#0B1120]/15 shrink-0 shadow-2xs"
                          style={{ background: swatchBg }}
                        />
                        <div className="min-w-0">
                          <p className="font-extrabold text-[#0B1120] truncate">{label}</p>
                          <p className="text-[10px] text-[#64748B]">
                            {typeof tb.rarity_percent === 'number'
                              ? L(
                                  `Рідкість ${tb.rarity_percent.toFixed(1)}%`,
                                  `Редкость ${tb.rarity_percent.toFixed(1)}%`,
                                  `Rarity ${tb.rarity_percent.toFixed(1)}%`,
                                )
                              : L(
                                  `${colCount} колекцій`,
                                  `${colCount} коллекций`,
                                  `${colCount} collections`,
                                )}
                            {typeof tb.supply === 'number' ? ` · ${tb.supply} ${pcsLabel}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        {typeof tb.floor_price === 'number' && tb.floor_price > 0 ? (
                          <p className="font-extrabold text-[#0B1120]">
                            {formatTon(tb.floor_price)} TON
                          </p>
                        ) : null}
                        <span className="font-extrabold text-[#0077C8] text-[11px]">
                          +{tb.avg_premium_percent.toFixed(1)}% {L('до флора', 'к флору', 'above floor')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

          </div>
        </div>
        </div>
      )}

      {/* TAB 1.5: CRAFT STATISTICS & CRAFTED MODELS */}
      {subTab === 'crafts' && (
        <div className="space-y-3">
          <div className="ton-card rounded-2xl p-3 flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#0B1120] shrink-0">
              {L('Колекція:', 'Коллекция:', 'Collection:')}
            </span>
            <select
              value={selectedShortName}
              onChange={(e) => setSelectedShortName(e.target.value)}
              className="flex-1 max-w-sm h-9 px-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-xs font-extrabold text-[#0B1120] focus:outline-none focus:border-[#0098EA]"
            >
              {collections.map((c) => (
                <option key={c.short_name} value={c.short_name}>
                  {c.name} ({formatTon(c.floor_price)} TON)
                </option>
              ))}
            </select>
          </div>

          <CollectionCraftPanel
            data={collectionCrafts}
            loading={craftsLoading}
            onInspectModel={handleInspectModel}
          />
        </div>
      )}

      {/* TAB 3: SORTABLE COLLECTIONS TABLE */}
      {subTab === 'rating' && (
        <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="font-display text-[14px] font-extrabold text-[#0B1120]">
              {L(`Усі колекції (${collections.length})`, `Все коллекции (${collections.length})`, `All collections (${collections.length})`)}
            </h2>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={L('Пошук серед усіх 124+ колекцій...', 'Поиск среди всех 124+ коллекций...', 'Search across all 124+ collections...')}
                  className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-xs font-medium text-[#0B1120] focus:outline-none focus:border-[#0098EA]"
                />
              </div>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                className="h-9 text-[11px] font-bold text-[#0077C8] bg-[#E8F5FE] border border-[#BAE3FC] px-2.5 rounded-xl focus:outline-none cursor-pointer shrink-0"
              >
                <option value="volume_desc">{L("Об'єм ↓", 'Объём ↓', 'Volume ↓')}</option>
                <option value="floor_desc">{L('Флор ↓', 'Флор ↓', 'Floor ↓')}</option>
                <option value="change_desc">{L('Зріст 24г ↓', 'Рост 24ч ↓', '24h Change ↓')}</option>
                <option value="liquidity_desc">{L('Ліквідність ↓', 'Ликвидность ↓', 'Liquidity ↓')}</option>
                <option value="spread_desc">{L('Bid-Ask Спред ↓', 'Bid-Ask Спред ↓', 'Bid-Ask Spread ↓')}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-[600px] overflow-y-auto pr-0.5">
            {collections.map((col) => {
              const up = col.change_24h_percent >= 0;
              return (
                <button
                  key={col.short_name}
                  type="button"
                  onClick={() => {
                    haptic('light');
                    setSelectedShortName(col.short_name);
                    setSubTab('charts');
                  }}
                  className={`w-full text-left flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors cursor-pointer ${
                    col.short_name === selectedShortName
                      ? 'bg-[#E8F5FE]/70 border-[#0098EA]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#BAE3FC]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl overflow-hidden bg-white border border-[#E2E8F0] shrink-0">
                      <NftImage
                        src={col.photo_url}
                        alt={col.name}
                        collectionName={col.name}
                        shortName={col.short_name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <p className="text-xs font-extrabold text-[#0B1120] truncate">
                          {col.name}
                        </p>
                        {col.wash_trade_flag && (
                          <AlertTriangle
                            className="w-3 h-3 text-[#0098EA] shrink-0"
                            aria-label={L('Wash-trade ризик', 'Wash-trade риск', 'Wash-trade risk')}
                          />
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-[#64748B] tabular-nums">
                        <span>{L('Лікв.', 'Ликв.', 'Liq.')} {col.liquidity_score}</span>
                        <span>·</span>
                        <span>Bid-Ask {col.bid_ask_spread_percent.toFixed(1)}%</span>
                        {col.arbitrage_spread_percent > 3 && (
                          <span className="text-[#0077C8] font-bold">
                            {L('Арб', 'Арб', 'Arb')} +{col.arbitrage_spread_percent.toFixed(1)}%
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-[12.5px] font-extrabold text-[#0B1120]">
                      {formatTon(col.floor_price)} TON
                    </p>
                    <p
                      className={`text-[10.5px] font-bold ${
                        up ? 'text-[#0098EA]' : 'text-[#64748B]'
                      }`}
                    >
                      {formatPercent(col.change_24h_percent)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
