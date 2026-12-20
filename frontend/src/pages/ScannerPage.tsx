import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AnalyzedListing,
  ArbitrageOpportunity,
  CollectionSummary,
  ScannerTraitsResponse,
} from '../types/api';
import { formatTon, getMarketMeta, haptic } from '../utils/format';
import { NftCard } from '../components/NftCard';
import { NftImage } from '../components/NftImage';
import {
  ScannerFilterSidebar,
  type ScannerFilterState,
} from '../components/ScannerFilterSidebar';
import { useI18n } from '../i18n';

interface ScannerPageProps {
  collections: CollectionSummary[];
  tonUsd: number;
  refreshTick: number;
  onSelectListing: (item: AnalyzedListing) => void;
  onNotify: (title: string, message?: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

const MARKET_OPTIONS = [
  { key: 'portals', label: 'Portals' },
  { key: 'getgems', label: 'Getgems' },
  { key: 'mrkt', label: 'MRKT' },
  { key: 'tonnel', label: 'Tonnel' },
  { key: 'fragment', label: 'Fragment' },
];

type SortOption = 'discount_desc' | 'profit_desc' | 'visual_desc' | 'price_asc' | 'newest';

export const ScannerPage: React.FC<ScannerPageProps> = ({
  collections,
  tonUsd,
  refreshTick,
  onSelectListing,
  onNotify,
}) => {
  const { t, lang } = useI18n();
  const L = (ua: string, ru: string, en: string) =>
    lang === 'en' ? en : lang === 'ru' ? ru : ua;
  const numLocale = lang === 'en' ? 'en-US' : lang === 'ru' ? 'ru-RU' : 'uk-UA';
  const [items, setItems] = useState<AnalyzedListing[]>([]);
  const [arbitrage, setArbitrage] = useState<ArbitrageOpportunity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [instantRefreshUnlocked, setInstantRefreshUnlocked] = useState(false);
  const lastManualRefreshRef = useRef<number>(0);

  useEffect(() => {
    let alive = true;
    api
      .getMyReferrals()
      .then((res) => {
        if (alive && res?.instant_refresh_active) setInstantRefreshUnlocked(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [totalAvailable, setTotalAvailable] = useState(0);
  const [hasMore, setHasMore] = useState(true);

  // Filters
  const [listingMode, setListingMode] = useState<'onchain' | 'offchain'>('onchain');
  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [collection, setCollection] = useState('');
  const [selectedMarkets, setSelectedMarkets] = useState<string[]>([]);
  const [showMarketMenu, setShowMarketMenu] = useState(false);
  const [sort, setSort] = useState<SortOption>('discount_desc');

  // Pro Collapsible Filter Sidebar (Desktop collapsible left rail + Mobile slide-over drawer)
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [traits, setTraits] = useState<ScannerTraitsResponse | null>(null);
  const [traitsLoading, setTraitsLoading] = useState<boolean>(false);
  const [proFilters, setProFilters] = useState<ScannerFilterState>({
    onSaleOnly: true,
    showLocked: true,
    selectedMarkets: MARKET_OPTIONS.map((m) => m.key),
    offchainCategories: [],
    minPrice: '',
    maxPrice: '',
    niceNumberOnly: false,
    monochromeOnly: false,
    craftedOnly: false,
    selectedModels: [],
    selectedBackdrops: [],
    selectedSymbols: [],
  });

  // Load real collection traits (models with PNGs, backdrops with radial hex, symbols with PNGs)
  useEffect(() => {
    let alive = true;
    setTraitsLoading(true);
    // Reset collection-specific model/symbol filters when switching collection
    setProFilters((prev) => ({
      ...prev,
      selectedModels: [],
      selectedSymbols: [],
    }));
    api
      .getScannerTraits(collection)
      .then((res) => {
        if (alive) setTraits(res);
      })
      .catch(() => {
        if (alive) setTraits(null);
      })
      .finally(() => {
        if (alive) setTraitsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [collection]);

  const requestSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const itemsRef = useRef<AnalyzedListing[]>([]);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchText.trim());
    }, 380);
    return () => window.clearTimeout(t);
  }, [searchText]);

  const filteredItems = useMemo(
    () =>
      items.filter((item) => {
        if (selectedMarkets.length > 0 && selectedMarkets.length < MARKET_OPTIONS.length) {
          if (!selectedMarkets.includes(String(item.market).toLowerCase())) {
            return false;
          }
        }
        if (searchText.trim()) {
          const tokens = searchText
            .trim()
            .toLowerCase()
            .split(/[\s#,]+/)
            .filter(Boolean);
          if (tokens.length > 0) {
            const blob = [
              item.collection_name,
              item.short_name,
              String(item.number),
              item.harmony_label || '',
              item.symbol_badge || '',
              item.trend_label || '',
              item.number_pattern || '',
              ...(item.attributes || []).map((a) => a.value),
            ]
              .join(' ')
              .toLowerCase();
            if (!tokens.every((t) => blob.includes(t))) {
              return false;
            }
          }
        }
        return true;
      }),
    [items, selectedMarkets, searchText],
  );

  const selectedCollectionObj = useMemo(
    () => collections.find((c) => c.short_name === collection),
    [collections, collection],
  );

  const effectiveMarkets = useMemo(() => {
    if (selectedMarkets.length > 0 && selectedMarkets.length < MARKET_OPTIONS.length) {
      return selectedMarkets;
    }
    if (proFilters.selectedMarkets.length > 0 && proFilters.selectedMarkets.length < MARKET_OPTIONS.length) {
      return proFilters.selectedMarkets;
    }
    return [];
  }, [selectedMarkets, proFilters.selectedMarkets]);

  const marketParam = effectiveMarkets.length > 0 ? effectiveMarkets.join(',') : undefined;
  const offchainCategoryParam =
    listingMode === 'offchain' && proFilters.offchainCategories.length > 0
      ? proFilters.offchainCategories.join(',')
      : undefined;
  const modelParam = proFilters.selectedModels.length > 0 ? proFilters.selectedModels.join(',') : undefined;
  const backdropParam = proFilters.selectedBackdrops.length > 0 ? proFilters.selectedBackdrops.join(',') : undefined;
  const symbolParam = proFilters.selectedSymbols.length > 0 ? proFilters.selectedSymbols.join(',') : undefined;
  const minPriceParam = proFilters.minPrice ? Number(proFilters.minPrice) : undefined;
  const maxPriceParam = proFilters.maxPrice ? Number(proFilters.maxPrice) : undefined;

  const activeProFiltersCount =
    (listingMode === 'offchain' ? proFilters.offchainCategories.length : 0) +
    proFilters.selectedModels.length +
    proFilters.selectedBackdrops.length +
    proFilters.selectedSymbols.length +
    (proFilters.minPrice ? 1 : 0) +
    (proFilters.maxPrice ? 1 : 0) +
    (proFilters.niceNumberOnly ? 1 : 0) +
    (proFilters.monochromeOnly ? 1 : 0) +
    (proFilters.craftedOnly ? 1 : 0) +
    (!proFilters.showLocked ? 1 : 0);

  // Fetch arbitrage top banner ONCE on mount (never re-trigger on every filter click!)
  useEffect(() => {
    let alive = true;
    api
      .getScannerArbitrage()
      .then((res) => {
        if (alive && res?.opportunities?.length) {
          setArbitrage(res.opportunities);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const fetchInitialListings = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    loadingMoreRef.current = false;
    setLoading(true);
    setLoadingMore(false);
    setTotalAvailable(0);
    setHasMore(true);

    try {
      const listRes = await api.getScannerListings({
        collection: collection || undefined,
        market: marketParam,
        listing_mode: listingMode,
        offchain_category: offchainCategoryParam,
        search: debouncedSearch || undefined,
        model: modelParam,
        backdrop: backdropParam,
        symbol: symbolParam,
        min_price: minPriceParam,
        max_price: maxPriceParam,
        nice_number_only: proFilters.niceNumberOnly || undefined,
        monochrome_only: proFilters.monochromeOnly || undefined,
        crafted_only: proFilters.craftedOnly || undefined,
        show_locked: proFilters.showLocked,
        min_discount: -100,
        sort,
        limit: 50,
        offset: 0,
      });

      if (seq !== requestSeqRef.current) return;

      const initialItems = listRes.items || [];
      setItems(initialItems);
      itemsRef.current = initialItems;

      const resolvedTotal =
        typeof listRes.total_available === 'number'
          ? listRes.total_available
          : typeof listRes.total === 'number'
            ? listRes.total
            : initialItems.length;
      setTotalAvailable(resolvedTotal);
      setHasMore(
        typeof listRes.has_more === 'boolean'
          ? listRes.has_more
          : resolvedTotal > initialItems.length || initialItems.length >= 50,
      );

      if (listRes.arbitrage_top && listRes.arbitrage_top.length > 0) {
        setArbitrage(listRes.arbitrage_top);
      }
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      onNotify(
        L('Не вдалося завантажити сканер', 'Не удалось загрузить сканер', 'Failed to load scanner'),
        err instanceof Error
          ? err.message
          : L('Перевірте підключення до бекенду', 'Проверьте подключение к серверу', 'Check backend connection'),
        'error',
      );
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    collection,
    marketParam,
    listingMode,
    offchainCategoryParam,
    debouncedSearch,
    modelParam,
    backdropParam,
    symbolParam,
    minPriceParam,
    maxPriceParam,
    proFilters.niceNumberOnly,
    proFilters.monochromeOnly,
    proFilters.craftedOnly,
    proFilters.showLocked,
    sort,
    onNotify,
  ]);

  const loadNextPage = useCallback(async () => {
    if (loading || loadingMoreRef.current || !hasMore) return;
    const seq = requestSeqRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);

    try {
      const currentOffset = itemsRef.current.length;
      const res = await api.getScannerListings({
        collection: collection || undefined,
        market: marketParam,
        listing_mode: listingMode,
        offchain_category: offchainCategoryParam,
        search: debouncedSearch || undefined,
        model: modelParam,
        backdrop: backdropParam,
        symbol: symbolParam,
        min_price: minPriceParam,
        max_price: maxPriceParam,
        nice_number_only: proFilters.niceNumberOnly || undefined,
        monochrome_only: proFilters.monochromeOnly || undefined,
        crafted_only: proFilters.craftedOnly || undefined,
        show_locked: proFilters.showLocked,
        min_discount: -100,
        sort,
        limit: 50,
        offset: currentOffset,
      });

      if (seq !== requestSeqRef.current) return;

      const incoming = res.items || [];
      const existingIds = new Set(itemsRef.current.map((x) => x.id));
      const fresh = incoming.filter((x) => x.id && !existingIds.has(x.id));

      const merged = fresh.length > 0 ? [...itemsRef.current, ...fresh] : itemsRef.current;
      if (fresh.length > 0) {
        itemsRef.current = merged;
        setItems(merged);
      }

      if (typeof res.total_available === 'number') {
        setTotalAvailable(res.total_available);
      } else if (typeof res.total === 'number' && res.total > 0) {
        setTotalAvailable((prev) => Math.max(prev, res.total));
      }

      const moreAvailable =
        incoming.length === 0
          ? false
          : typeof res.has_more === 'boolean'
            ? res.has_more && fresh.length > 0
            : fresh.length > 0 && incoming.length >= 50;
      setHasMore(moreAvailable);
    } catch {
      // keep existing items & allow user to retry via scroll or button
    } finally {
      if (seq === requestSeqRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [
    loading,
    hasMore,
    collection,
    marketParam,
    listingMode,
    offchainCategoryParam,
    debouncedSearch,
    modelParam,
    backdropParam,
    symbolParam,
    minPriceParam,
    maxPriceParam,
    proFilters.niceNumberOnly,
    proFilters.monochromeOnly,
    proFilters.craftedOnly,
    proFilters.showLocked,
    sort,
  ]);

  useEffect(() => {
    fetchInitialListings();
  }, [fetchInitialListings, refreshTick]);

  // Infinite scroll observer near bottom of the feed
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || loading || !hasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadNextPage();
        }
      },
      { root: null, rootMargin: '420px 0px', threshold: 0.01 },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [loading, hasMore, loadNextPage, items.length]);

  const handleHardRefresh = async () => {
    haptic('light');
    const nowMs = Date.now();
    const cooldownMs = 5 * 60 * 1000;
    if (!instantRefreshUnlocked && lastManualRefreshRef.current > 0 && nowMs - lastManualRefreshRef.current < cooldownMs) {
      const waitMin = Math.max(1, Math.ceil((cooldownMs - (nowMs - lastManualRefreshRef.current)) / 60000));
      onNotify(
        t('scanner.cooldown_title', { min: waitMin }),
        t('scanner.cooldown_desc'),
        'info',
      );
      return;
    }
    lastManualRefreshRef.current = nowMs;
    setRefreshing(true);
    try {
      await api.refreshScanner();
      await fetchInitialListings();
      onNotify(t('scanner.refreshed_title'), t('scanner.refreshed_desc'), 'success');
    } catch (err) {
      onNotify(
        t('scanner.refresh_err'),
        err instanceof Error ? err.message : '',
        'error',
      );
    } finally {
      setRefreshing(false);
    }
  };

  const resetAllFilters = () => {
    setSearchText('');
    setCollection('');
    setSelectedMarkets([]);
    setShowMarketMenu(false);
    setSort('discount_desc');
  };

  const toggleMarketChoice = (key: string) => {
    haptic('light');
    setSelectedMarkets((prev) => {
      if (prev.includes(key)) {
        return prev.filter((k) => k !== key);
      }
      const next = [...prev, key];
      return next.length === MARKET_OPTIONS.length ? [] : next;
    });
  };

  const marketButtonLabel = (() => {
    if (selectedMarkets.length === 0 || selectedMarkets.length === MARKET_OPTIONS.length) {
      return t('scanner.market_all');
    }
    if (selectedMarkets.length <= 2) {
      const labels = selectedMarkets.map(
        (k) => MARKET_OPTIONS.find((m) => m.key === k)?.label || k,
      );
      return t('scanner.market_selected', { value: labels.join(', ') });
    }
    return t('scanner.market_count', { count: selectedMarkets.length });
  })();

  const handleClickArbitrage = async (opp: ArbitrageOpportunity) => {
    haptic('light');
    if (opp.listing) {
      onSelectListing(opp.listing);
      return;
    }
    try {
      const query =
        opp.tg_id ||
        (opp.number ? `${opp.collection_name} #${opp.number}` : opp.collection_name);
      const res = await api.runXRay(query);
      if (res?.item) {
        onSelectListing(res.item);
      }
    } catch {
      setCollection(opp.short_name);
    }
  };

  return (
    <div className="space-y-4 pb-4">
      {/* Cross-Market Arbitrage Strip (Real Specific NFTs) */}
      <section>
        <div className="flex items-center justify-between px-0.5 mb-2">
          <div className="flex items-center gap-1.5">
            <span className="w-6 h-6 rounded-lg bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center">
              <TrendingUp className="w-3.5 h-3.5 text-[#0098EA]" />
            </span>
            <h2 className="font-display text-[14px] font-extrabold text-[#0B1120]">
              {t('scanner.arbitrage_title')}
            </h2>
          </div>
          <span className="text-[11px] font-bold text-[#0077C8] bg-[#E8F5FE] border border-[#BAE3FC] px-2.5 py-0.5 rounded-full tabular-nums">
            {t('scanner.arbitrage_pairs', { count: arbitrage.length })}
          </span>
        </div>

        {arbitrage.length === 0 && !loading ? (
          <div className="ton-card rounded-2xl p-3 text-xs text-[#64748B] text-center">
            {t('scanner.arbitrage_empty')}
          </div>
        ) : (
          <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1 -mx-3 px-3 sm:mx-0 sm:px-0">
            {arbitrage.slice(0, 10).map((opp) => {
              const buyMeta = getMarketMeta(opp.buy_market);
              const sellMeta = getMarketMeta(opp.sell_market);
              const nftNumber = opp.number ?? opp.listing?.number;
              const nftPhoto = opp.photo_url || opp.listing?.photo_url;
              return (
                <button
                  key={opp.id}
                  type="button"
                  onClick={() => handleClickArbitrage(opp)}
                  className="shrink-0 w-[244px] sm:w-[258px] text-left ton-card ton-card-hover rounded-2xl p-3 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-xl overflow-hidden bg-[#F4F7FB] border border-[#E2E8F0] shrink-0">
                      <NftImage
                        src={nftPhoto}
                        alt={opp.collection_name}
                        collectionName={opp.collection_name}
                        shortName={opp.short_name}
                        modelName={opp.model_name || opp.listing?.attributes?.find((a) => a.type === 'model')?.value}
                        backdropName={opp.listing?.attributes?.find((a) => a.type === 'backdrop')?.value}
                        symbolName={opp.listing?.attributes?.find((a) => a.type === 'symbol')?.value}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-extrabold text-[#0B1120] truncate">
                        {opp.collection_name}
                        {nftNumber ? ` #${nftNumber}` : ''}
                      </p>
                      <span className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#E8F5FE] text-[#0077C8] mt-0.5 truncate max-w-full">
                        {opp.model_name
                          ? opp.model_name
                          : opp.type === 'instant_offer'
                            ? t('scanner.instant_offer')
                            : t('scanner.real_lot')}
                      </span>
                    </div>
                  </div>

                  {/* Route */}
                  <div className="mt-2.5 flex items-center justify-between gap-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-2.5 py-1.5 text-[11px] tabular-nums">
                    <div>
                      <span className={`inline-flex items-center gap-1 font-bold ${buyMeta.text}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${buyMeta.dot}`} />
                        {buyMeta.label}
                      </span>
                      <p className="font-extrabold text-[#0B1120]">
                        {formatTon(opp.buy_price)} TON
                      </p>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                    <div className="text-right">
                      <span className={`inline-flex items-center gap-1 font-bold ${sellMeta.text}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${sellMeta.dot}`} />
                        {sellMeta.label}
                      </span>
                      <p className="font-extrabold text-[#0B1120]">
                        {formatTon(opp.sell_price)} TON
                      </p>
                    </div>
                  </div>

                  {/* Net Profit */}
                  <div className="mt-2 flex items-center justify-between tabular-nums">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#E8F5FE] text-[#0077C8] text-[11px] font-extrabold">
                      +{formatTon(opp.net_profit_ton)} TON
                    </span>
                    <span className="text-[11px] font-extrabold text-[#0098EA]">
                      ROI +{opp.roi_percent.toFixed(1)}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Full-Width Oval On-chain / Off-chain Switcher */}
      <div className="space-y-1.5">
        <div
          role="tablist"
          aria-label={L('Режим сканера', 'Режим сканера', 'Scanner mode')}
          className="w-full rounded-full p-1 bg-white border border-[#E2E8F0] grid grid-cols-2 gap-1 shadow-[0_2px_8px_rgba(11,17,32,0.03)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={listingMode === 'onchain'}
            onClick={() => {
              if (listingMode === 'onchain') return;
              haptic('light');
              setItems([]);
              itemsRef.current = [];
              setListingMode('onchain');
            }}
            className={`h-9 text-xs font-extrabold rounded-full transition-all cursor-pointer ${
              listingMode === 'onchain'
                ? 'bg-[#0098EA] text-white shadow-[0_4px_12px_rgba(0,152,234,0.28)]'
                : 'text-[#334155] hover:text-[#0B1120] hover:bg-[#F4F7FB]'
            }`}
          >
            On-chain
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={listingMode === 'offchain'}
            onClick={() => {
              if (listingMode === 'offchain') return;
              haptic('light');
              setItems([]);
              itemsRef.current = [];
              setListingMode('offchain');
            }}
            className={`h-9 text-xs font-extrabold rounded-full transition-all cursor-pointer ${
              listingMode === 'offchain'
                ? 'bg-[#0098EA] text-white shadow-[0_4px_12px_rgba(0,152,234,0.28)]'
                : 'text-[#334155] hover:text-[#0B1120] hover:bg-[#F4F7FB]'
            }`}
          >
            Off-chain
          </button>
        </div>
        {listingMode === 'offchain' && (
          <p className="text-[11px] font-semibold text-[#64748B] text-center px-2">
            {t('scanner.offchain_hint')}
          </p>
        )}
      </div>

      {/* Filter Toolbar — Exact 4-Row User Layout */}
      <section className="ton-card rounded-2xl p-3 sm:p-3.5 space-y-2.5">
        {/* Row 1: Instant Search Input */}
        <div className="relative w-full">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={t('scanner.search_placeholder')}
            className="w-full h-10 pl-8 pr-8 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-xs font-semibold text-[#0B1120] placeholder:text-[#64748B] focus:outline-none focus:border-[#0098EA] focus:bg-white transition-colors"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => setSearchText('')}
              aria-label={t('scanner.clear_search')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#334155] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Row 2: 50/50 Collection Select + BLACK Оновити Button */}
        <div className="grid grid-cols-2 gap-2 w-full">
          <select
            value={collection}
            onChange={(e) => setCollection(e.target.value)}
            className="h-10 w-full px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-xs font-bold text-[#0B1120] focus:outline-none focus:border-[#0098EA]"
          >
            <option value="">
              {t('scanner.all_collections', { count: collections.length > 0 ? collections.length : 124 })}
            </option>
            {collections.map((c) => (
              <option key={c.short_name} value={c.short_name}>
                {c.name} — {formatTon(c.floor_price)} TON
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={refreshing}
            onClick={handleHardRefresh}
            className="h-10 w-full rounded-xl bg-[#F4F7FB] hover:bg-[#E8F5FE] border border-[#E2E8F0] text-[#0B1120] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#0B1120] ${refreshing ? 'animate-spin' : ''}`} />
            <span>{t('scanner.refresh')}</span>
          </button>
        </div>

        {/* Row 3: Full-Width Light-Grey Multi-Select "Маркет" Button */}
        <div className="w-full relative">
          <button
            type="button"
            onClick={() => {
              haptic('light');
              setShowMarketMenu((v) => !v);
            }}
            className="h-10 w-full rounded-xl bg-[#F4F7FB] hover:bg-[#E8F5FE] border border-[#E2E8F0] text-[#0B1120] text-xs font-bold flex items-center justify-between px-3.5 cursor-pointer transition-colors"
          >
            <span>{marketButtonLabel}</span>
            <ChevronDown
              className={`w-4 h-4 text-[#0B1120] transition-transform ${showMarketMenu ? 'rotate-180' : ''}`}
            />
          </button>

          {showMarketMenu && (
            <div className="w-full mt-1.5 p-2 rounded-xl bg-white border border-[#E2E8F0] shadow-lg grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  haptic('light');
                  setSelectedMarkets([]);
                }}
                className={`h-9 px-2.5 rounded-lg text-xs font-bold border flex items-center justify-between cursor-pointer transition-colors ${
                  selectedMarkets.length === 0
                    ? 'bg-[#E8F5FE] text-[#0077C8] border-[#0098EA]'
                    : 'bg-[#F4F7FB] text-[#0B1120] border-[#E2E8F0] hover:border-[#BAE3FC]'
                }`}
              >
                <span>{t('scanner.all')}</span>
                {selectedMarkets.length === 0 && <Check className="w-3.5 h-3.5 text-[#0098EA]" />}
              </button>

              {MARKET_OPTIONS.map((m) => {
                const isSelected = selectedMarkets.includes(m.key);
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => toggleMarketChoice(m.key)}
                    className={`h-9 px-2.5 rounded-lg text-xs font-bold border flex items-center justify-between cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#E8F5FE] text-[#0077C8] border-[#0098EA]'
                        : 'bg-[#F4F7FB] text-[#0B1120] border-[#E2E8F0] hover:border-[#BAE3FC]'
                    }`}
                  >
                    <span>{m.label}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#0098EA]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Row 4: Filter Sidebar Toggle + Count + Sort Selector */}
        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => {
              haptic('light');
              setSidebarOpen((prev) => !prev);
            }}
            className={`h-9 px-3 rounded-xl text-xs font-extrabold border inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
              sidebarOpen || activeProFiltersCount > 0
                ? 'bg-[#0098EA] text-white border-[#0098EA]'
                : 'bg-[#F4F7FB] hover:bg-[#E8F5FE] text-[#0B1120] border-[#E2E8F0]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{t('scanner.filters')}</span>
            {activeProFiltersCount > 0 && (
              <span
                className={`px-1.5 py-0.2 rounded-md text-[10px] tabular-nums ${
                  sidebarOpen || activeProFiltersCount > 0
                    ? 'bg-white/25 text-white'
                    : 'bg-[#E8F5FE] text-[#0077C8]'
                }`}
              >
                {activeProFiltersCount}
              </span>
            )}
          </button>

          <span className="text-xs font-extrabold text-[#0B1120] tabular-nums truncate">
            {(() => {
              if (listingMode === 'offchain' && !debouncedSearch && activeProFiltersCount === 0) {
                const offchainPool = selectedCollectionObj
                  ? Math.max(0, (selectedCollectionObj.supply || 0) - (selectedCollectionObj.listed_count || 0))
                  : collections.reduce((acc, c) => acc + Math.max(0, (c.supply || 0) - (c.listed_count || 0)), 0);
                if (offchainPool > filteredItems.length) {
                  return t('scanner.shown_of_offchain', {
                    shown: filteredItems.length.toLocaleString(numLocale),
                    total: offchainPool.toLocaleString(numLocale),
                  });
                }
              }
              const realTotal = Math.max(
                totalAvailable,
                selectedCollectionObj && !debouncedSearch && activeProFiltersCount === 0 && effectiveMarkets.length === 0
                  ? selectedCollectionObj.listed_count || 0
                  : 0,
              );
              if (realTotal > filteredItems.length) {
                return t(
                  listingMode === 'offchain'
                    ? 'scanner.shown_of_offchain'
                    : 'scanner.shown_of_onsale',
                  {
                    shown: filteredItems.length.toLocaleString(numLocale),
                    total: realTotal.toLocaleString(numLocale),
                  },
                );
              }
              return t(
                listingMode === 'offchain' ? 'scanner.offchain_count' : 'scanner.lots_count',
                { count: filteredItems.length.toLocaleString(numLocale) },
              );
            })()}
          </span>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortOption)}
            className="h-9 px-2.5 rounded-xl bg-[#F4F7FB] hover:bg-[#E8F5FE] border border-[#E2E8F0] text-[#0B1120] text-xs font-bold focus:outline-none focus:border-[#0098EA] cursor-pointer transition-colors shrink-0"
          >
            <option value="discount_desc">{t('scanner.sort_discount')}</option>
            <option value="visual_desc">{t('scanner.sort_visual')}</option>
            <option value="profit_desc">{t('scanner.sort_profit')}</option>
            <option value="price_asc">{t('scanner.sort_price_asc')}</option>
            <option value="newest">{t('scanner.sort_newest')}</option>
          </select>
        </div>
      </section>

      {/* Main Content Area: Optional Collapsible Left Filter Sidebar + Responsive NFT Grid */}
      <div className="flex items-start gap-4">
        <ScannerFilterSidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          listingMode={listingMode}
          filters={proFilters}
          onChangeFilters={(next) => {
            setProFilters(next);
            if (next.selectedMarkets.length < MARKET_OPTIONS.length) {
              setSelectedMarkets(next.selectedMarkets);
            } else {
              setSelectedMarkets([]);
            }
          }}
          onResetFilters={() => {
            setProFilters({
              onSaleOnly: true,
              showLocked: true,
              selectedMarkets: MARKET_OPTIONS.map((m) => m.key),
              offchainCategories: [],
              minPrice: '',
              maxPrice: '',
              niceNumberOnly: false,
              monochromeOnly: false,
              craftedOnly: false,
              selectedModels: [],
              selectedBackdrops: [],
              selectedSymbols: [],
            });
            setSelectedMarkets([]);
          }}
          traits={traits}
          traitsLoading={traitsLoading}
          resultsCount={filteredItems.length}
          hasCollectionSelected={Boolean(collection)}
        />

        <div className="flex-1 min-w-0 space-y-3">
      {/* Responsive Marketplace Grid (2 phone -> 3 sm -> 4 md -> 5 lg -> 6 xl) */}
      {loading ? (
        <div
          className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 ${
            sidebarOpen ? 'lg:grid-cols-4 xl:grid-cols-5' : 'lg:grid-cols-5 xl:grid-cols-6'
          } gap-3`}
        >
          {Array.from({ length: 12 }).map((_, idx) => (
            <div
              key={idx}
              className="ton-card rounded-2xl overflow-hidden animate-pulse"
            >
              <div className="aspect-square bg-[#E8F5FE]" />
              <div className="p-2.5 space-y-2">
                <div className="h-3.5 bg-[#E2E8F0] rounded w-3/4" />
                <div className="h-3 bg-[#F1F5F9] rounded w-1/2" />
                <div className="h-5 bg-[#E8F5FE] rounded w-2/3" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="ton-card rounded-2xl p-8 text-center max-w-md mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center mx-auto mb-2.5">
            <SlidersHorizontal className="w-5 h-5 text-[#0098EA]" />
          </div>
          <p className="text-sm font-bold text-[#0B1120]">{t('scanner.empty_title')}</p>
          <p className="text-xs text-[#64748B] mt-1">
            {t('scanner.empty_desc')}
          </p>
          <button
            type="button"
            onClick={resetAllFilters}
            className="mt-3 px-4 py-2 rounded-xl bg-[#E8F5FE] hover:bg-[#D4ECFD] border border-[#BAE3FC] text-[#0077C8] text-xs font-bold cursor-pointer transition-colors"
          >
            {t('scanner.reset_filters')}
          </button>
        </div>
      ) : (
        <>
          <div
            className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 ${
              sidebarOpen ? 'lg:grid-cols-4 xl:grid-cols-5' : 'lg:grid-cols-5 xl:grid-cols-6'
            } gap-3`}
          >
            {filteredItems.map((item) => (
              <NftCard
                key={item.id}
                item={item}
                tonUsd={tonUsd}
                offchainMode={listingMode === 'offchain'}
                onSelect={onSelectListing}
              />
            ))}
          </div>

          {/* Infinite Scroll Sentinel & Load-More Footer */}
          <div ref={sentinelRef} className="pt-2 pb-1 flex flex-col items-center justify-center gap-2">
            {loadingMore ? (
              <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-bold text-[#334155] shadow-sm">
                <Loader2 className="w-4 h-4 text-[#0098EA] animate-spin" />
                <span>{t('scanner.loading_more')}</span>
              </div>
            ) : hasMore ? (
              <button
                type="button"
                onClick={() => {
                  haptic('light');
                  loadNextPage();
                }}
                className="px-5 py-2.5 rounded-xl bg-[#F4F7FB] hover:bg-[#E8F5FE] border border-[#E2E8F0] hover:border-[#BAE3FC] text-[#0B1120] text-xs font-bold cursor-pointer transition-colors"
              >
                {t('scanner.load_more')}
              </button>
            ) : (
              <p className="text-[11px] font-semibold text-[#64748B]">
                {t('scanner.all_loaded', { count: filteredItems.length.toLocaleString(numLocale) })}
              </p>
            )}
          </div>
        </>
      )}
        </div>
      </div>
    </div>
  );
};
