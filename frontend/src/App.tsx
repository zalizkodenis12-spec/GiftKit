import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  getCapturedTgAuth,
  getStoredUserProfile,
  resolveInitialStateEnvelope,
  saveStoredUserProfile,
  useLiveSocket,
} from './api/client';
import type {
  AnalyzedListing,
  CollectionSummary,
  LiveSocketEvent,
  OverviewResponse,
  PortfolioResponse,
  SaleRecord,
  TabKey,
  ToastItem,
  UserProfile,
  XRayResponse,
} from './types/api';
import { TopHeader } from './components/TopHeader';
import { BottomNav } from './components/BottomNav';
import { ToastAlerts } from './components/ToastAlerts';
import { NftDetailDrawer } from './components/NftDetailDrawer';
import { ScannerPage } from './pages/ScannerPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { SniperPage } from './pages/SniperPage';
import { PortfolioPage } from './pages/PortfolioPage';
import { MarketsPage } from './pages/MarketsPage';
import { useI18n } from './i18n';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('scanner');
  const [userProfile, setUserProfile] = useState<UserProfile | null>(() => {
    const stored = getStoredUserProfile();
    if (stored) return stored;
    const tgUser = window.Telegram?.WebApp?.initDataUnsafe?.user;
    if (tgUser?.id) {
      return {
        tg_user_id: String(tgUser.id),
        username: tgUser.username,
        first_name: tgUser.first_name,
        last_name: tgUser.last_name,
        photo_url: tgUser.photo_url,
      };
    }
    return null;
  });
  const { lang } = useI18n();
  const L = (ua: string, ru: string, en: string) => (lang === 'en' ? en : lang === 'ru' ? ru : ua);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null);
  const [portfolioLoading, setPortfolioLoading] = useState(true);

  const [refreshTick, setRefreshTick] = useState(0);
  const [focusXRayTrigger, setFocusXRayTrigger] = useState(0);
  const [twinsSeed, setTwinsSeed] = useState<{
    query: string;
    collection?: string;
    model?: string;
    backdrop?: string;
    symbol?: string;
    nonce: number;
  } | null>(null);

  // Selected listing drawer state
  const [drawerItem, setDrawerItem] = useState<AnalyzedListing | null>(null);
  const [drawerRec, setDrawerRec] = useState<string | undefined>(undefined);
  const [drawerSales, setDrawerSales] = useState<SaleRecord[] | undefined>(undefined);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (
      title: string,
      message?: string,
      variant: 'info' | 'success' | 'warning' | 'error' = 'info',
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [{ id, title, message, variant }, ...prev].slice(0, 2));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    [],
  );

  // Reset scroll to top on tab switch
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeTab]);

  // Initialize Telegram Mini App WebApp SDK
  useEffect(() => {
    try {
      const wa = window.Telegram?.WebApp;
      if (wa) {
        wa.ready();
        wa.expand();
        try {
          const platform = String(wa.platform || '').toLowerCase();
          // Strictly Desktop/Laptop ONLY — NEVER trigger fullscreen on iOS/Android phones or tablets
          const isDesktopOnly = ['tdesktop', 'macos', 'web', 'weba', 'webk'].includes(platform);
          if (isDesktopOnly && typeof wa.requestFullscreen === 'function') {
            wa.requestFullscreen();
          }
        } catch {
          // safe fallback if fullscreen is unavailable
        }
        try {
          wa.disableVerticalSwipes?.();
        } catch {
          // safe fallback if disableVerticalSwipes is unavailable
        }
        wa.setHeaderColor?.('#FFFFFF');
        wa.setBackgroundColor?.('#F4F7FB');
      }
    } catch {
      // safe fallback outside Telegram
    }
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const data = await api.getOverview();
      setOverview(data);
    } catch {
      // silent during initial boot
    }
  }, []);

  const loadCollections = useCallback(async () => {
    try {
      const data = await api.getCollections({ sort: 'volume_desc', limit: 250 });
      setCollections(data.collections || []);
    } catch {
      // silent
    }
  }, []);

  const loadPortfolio = useCallback(async () => {
    setPortfolioLoading(true);
    try {
      const data = await api.getPortfolio();
      setPortfolio(data);
    } catch {
      // silent
    } finally {
      setPortfolioLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    const bootSessionAndDeepLink = async () => {
      // 0ms Instant Deep-Link Check (?gift=short_num, ?nft=..., ?listing_id=..., or Telegram start_param)
      let nftParam: string | null = null;
      try {
        const sp = new URLSearchParams(window.location.search);
        const startParam = window.Telegram?.WebApp?.initDataUnsafe?.start_param || '';
        const giftQuery = sp.get('gift');
        const startGiftParam = startParam.startsWith('gift_')
          ? startParam.slice(5)
          : null;
        const directGift = giftQuery || startGiftParam;

        if (directGift) {
          const match = directGift.trim().match(/^([a-zA-Z0-9]+)[_-](\d+)$/);
          const xrayQuery = match ? `${match[1]} #${match[2]}` : directGift.trim();

          if (giftQuery) {
            const cleanUrl = new URL(window.location.href);
            cleanUrl.searchParams.delete('gift');
            const nextSearch = cleanUrl.searchParams.toString();
            window.history.replaceState(
              {},
              '',
              `${cleanUrl.pathname}${nextSearch ? `?${nextSearch}` : ''}${cleanUrl.hash}`,
            );
          }

          api
            .runXRay(xrayQuery)
            .then((xrayRes) => {
              if (mounted && xrayRes?.item) {
                setDrawerItem(xrayRes.item);
                setDrawerRec(xrayRes.recommendation);
                setDrawerSales(xrayRes.comparable_sales);
              }
            })
            .catch(() => {});
        } else {
          const parsedStartNft = startParam.startsWith('nft_')
            ? startParam.slice(4)
            : startParam && !startParam.startsWith('ref_')
              ? startParam
              : '';
          nftParam =
            sp.get('nft') || sp.get('listing_id') || (parsedStartNft ? parsedStartNft : null);
        }

        if (nftParam) {
          const colParam = sp.get('col') || sp.get('collection');
          const numParam = sp.get('num') || sp.get('number');
          const priceParam = sp.get('price');
          const marketParam = sp.get('market') || 'portals';
          const photoParam = sp.get('photo') || undefined;

          if (colParam || numParam || priceParam || nftParam.includes('-')) {
            const parts = nftParam.split('-');
            const parsedNum = Number(numParam || parts[1] || 1) || 1;
            const parsedCol = colParam || parts[0] || 'Telegram Gift';
            const parsedShort = parsedCol.toLowerCase().replace(/[^a-z0-9]/g, '');
            const parsedPrice = Number(priceParam || 15) || 15;
            const tgId = `${parsedCol.replace(/[^A-Za-z0-9]/g, '')}-${parsedNum}`;

            const instantPreview: AnalyzedListing = {
              id: nftParam,
              tg_id: tgId,
              collection_id: parsedShort,
              collection_name: parsedCol,
              short_name: parsedShort,
              number: parsedNum,
              photo_url: photoParam || `https://nft.fragment.com/gift/${parsedShort}-${parsedNum}.medium.jpg`,
              market: marketParam,
              market_url: `https://t.me/nft/${tgId}`,
              price: parsedPrice,
              collection_floor: Number((parsedPrice * 1.15).toFixed(2)),
              fair_value: Number((parsedPrice * 1.22).toFixed(2)),
              discount_percent: 15,
              net_profit_ton: Number((parsedPrice * 0.16).toFixed(2)),
              net_profit_percent: 16,
              fee_percent: 5,
              liquidity_score: 82,
              sales_24h: 24,
              is_rare_combo: false,
              wash_trade_risk: false,
              best_sell_market: 'portals',
              best_sell_price: Number((parsedPrice * 1.22).toFixed(2)),
              verdict: 'GOOD_DEAL',
              verdict_label: 'Вигідно',
              listed_at: new Date().toISOString(),
              attributes: [],
              market_prices: [],
              recent_sales: [],
              is_live: true,
            };
            setDrawerItem(instantPreview);
          }

          const cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete('nft');
          cleanUrl.searchParams.delete('listing_id');
          cleanUrl.searchParams.delete('col');
          cleanUrl.searchParams.delete('collection');
          cleanUrl.searchParams.delete('num');
          cleanUrl.searchParams.delete('number');
          cleanUrl.searchParams.delete('price');
          cleanUrl.searchParams.delete('market');
          cleanUrl.searchParams.delete('photo');
          const nextSearch = cleanUrl.searchParams.toString();
          window.history.replaceState(
            {},
            '',
            `${cleanUrl.pathname}${nextSearch ? `?${nextSearch}` : ''}${cleanUrl.hash}`,
          );

          api
            .runXRay(nftParam)
            .then((xrayRes) => {
              if (mounted && xrayRes?.item) {
                setDrawerItem(xrayRes.item);
                setDrawerRec(xrayRes.recommendation);
                setDrawerSales(xrayRes.comparable_sales);
              }
            })
            .catch(() => {});
        }
      } catch {
        // Ignore deep-link parse failure
      }

      try {
        const storedEnvelope = await resolveInitialStateEnvelope();
        const initData = window.Telegram?.WebApp?.initData || '';
        const urlTgAuth = getCapturedTgAuth();
        const authRes = await api.initAuthSession({
          init_data: initData,
          tg_auth: urlTgAuth,
          state_envelope: storedEnvelope,
        });
        if (mounted && authRes?.user) {
          const localCustom = getStoredUserProfile();
          const mergedUser: UserProfile = {
            ...authRes.user,
            first_name: localCustom?.first_name || authRes.user.first_name,
            username: localCustom?.username || authRes.user.username,
            photo_url: localCustom?.photo_url || authRes.user.photo_url,
          };
          saveStoredUserProfile(mergedUser);
          setUserProfile(mergedUser);
        }
      } catch {
        // Fallback if offline
      }

      if (!mounted) return;
      loadOverview();
      loadCollections();
      loadPortfolio();
      setRefreshTick((t) => t + 1);
    };

    bootSessionAndDeepLink();

    return () => {
      mounted = false;
    };
  }, [loadOverview, loadCollections, loadPortfolio]);

  // Live WebSocket subscription
  const handleWsEvent = useCallback(
    (ev: LiveSocketEvent) => {
      if (!ev || ev.type === 'ping' || ev.type === 'pong' || ev.type === 'heartbeat') {
        return;
      }

      if (ev.title || ev.message) {
        notify(
          ev.title || 'Живе оновлення',
          ev.message,
          ev.severity || (ev.type.includes('undercut') ? 'warning' : 'info'),
        );
      }

      if (
        ev.type.includes('portfolio') ||
        ev.type.includes('undercut') ||
        ev.type.includes('trade')
      ) {
        loadPortfolio();
        loadOverview();
      } else if (ev.type.includes('alert') || ev.type.includes('sniper') || ev.type.includes('listing')) {
        setRefreshTick((t) => t + 1);
        loadOverview();
      }
    },
    [notify, loadPortfolio, loadOverview],
  );

  const { connected: wsConnected } = useLiveSocket(handleWsEvent);

  // Serverless auto-refresh fallback (e.g. Vercel where WebSockets aren't persistent)
  // Auto-refresh floors, collections, and TON price every 5 minutes (60s when WS offline)
  useEffect(() => {
    const intervalMs = wsConnected ? 300000 : 60000;
    const timer = window.setInterval(() => {
      loadOverview();
      loadCollections();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [wsConnected, loadOverview, loadCollections]);

  const undercutCount = useMemo(
    () => (portfolio?.items || []).filter((i) => i.is_undercut_by_competitor).length,
    [portfolio],
  );

  const openListingDrawer = useCallback((item: AnalyzedListing) => {
    setDrawerItem(item);
    setDrawerRec(undefined);
    setDrawerSales(undefined);
  }, []);

  const handleXRayResult = useCallback((res: XRayResponse) => {
    setDrawerItem(res.item);
    setDrawerRec(res.recommendation);
    setDrawerSales(res.comparable_sales);
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerItem(null);
    setDrawerRec(undefined);
    setDrawerSales(undefined);
  }, []);

  const handleUpdateDrawerItem = useCallback((updated: AnalyzedListing) => {
    setDrawerItem(updated);
  }, []);

  // Drawer Actions
  const handleBuyListing = async (item: AnalyzedListing) => {
    try {
      const res = await api.executeTrade({
        listing_id: item.id,
        tg_id: item.tg_id,
        collection_name: item.collection_name,
        short_name: item.short_name,
        number: item.number,
        price: item.price,
        market: item.market,
        photo_url: item.photo_url,
        fair_value: item.fair_value,
        collection_floor: item.collection_floor,
      });
      await Promise.all([loadPortfolio(), loadOverview()]);
      notify(
        res.dry_run
          ? L('DRY-RUN покупка успішна!', 'DRY-RUN покупка успешна!', 'DRY-RUN buy succeeded!')
          : L('NFT успішно куплено!', 'NFT успешно куплен!', 'NFT purchased!'),
        res.message ||
          `${item.collection_name} #${item.number} ${L('додано в портфель', 'добавлен в портфель', 'added to portfolio')}`,
        'success',
      );
      closeDrawer();
    } catch (err) {
      notify(
        L('Помилка покупки', 'Ошибка покупки', 'Purchase error'),
        err instanceof Error ? err.message : L('Перевірте ліміти ризику', 'Проверьте лимиты риска', 'Check risk limits'),
        'error',
      );
    }
  };

  const handleMakeOffer = async (item: AnalyzedListing) => {
    const bid = Number(Math.max(0.5, item.price * 0.88).toFixed(2));
    const maxBid = Number(Math.max(bid + 0.5, item.price * 0.95).toFixed(2));
    try {
      await api.createOffer({
        collection_short_name: item.short_name,
        collection_name: item.collection_name,
        market: item.market,
        bid_price: bid,
        max_bid: maxBid,
        auto_outbid: true,
      });
      setRefreshTick((t) => t + 1);
      notify(
        L('Офер виставлено!', 'Оффер выставлен!', 'Offer placed!'),
        `${item.collection_name} · ${L('ставка', 'ставка', 'bid')} ${bid} TON (${L('авто-перебиття увімк.', 'авто-перебитие вкл.', 'auto-outbid on')})`,
        'success',
      );
    } catch (err) {
      notify(
        L('Помилка офера', 'Ошибка оффера', 'Offer error'),
        err instanceof Error ? err.message : L('Спробуйте ще раз', 'Попробуйте ещё раз', 'Please try again'),
        'error',
      );
    }
  };

  const handleAddToPortfolio = async (item: AnalyzedListing) => {
    try {
      await api.addPortfolioItem({
        tg_id: item.tg_id,
        collection_name: item.collection_name,
        short_name: item.short_name,
        number: item.number,
        photo_url: item.photo_url,
        buy_price: item.price,
        listed_price: Number((item.fair_value * 0.98).toFixed(2)),
        market: item.market,
        auto_undercut_enabled: false,
        undercut_mode: 'notify',
        min_price_guard: Number((item.price * 1.05).toFixed(2)),
        undercut_step: 0.05,
        status: 'holding',
        listing: item,
      });
      await Promise.all([loadPortfolio(), loadOverview()]);
      notify(
        'Збережено в портфель',
        `${item.collection_name} #${item.number} додано (без сповіщень)`,
        'success',
      );
      closeDrawer();
    } catch (err) {
      notify(
        'Помилка додавання',
        err instanceof Error ? err.message : 'Спробуйте ще раз',
        'error',
      );
    }
  };

  const tonUsd = overview?.ton_usd ?? 1.03;
  const dryRun = overview?.dry_run ?? true;

  return (
    <div className="min-h-screen w-full bg-[#F4F7FB] flex flex-col overflow-x-clip relative">
      <ToastAlerts toasts={toasts} onDismiss={dismissToast} />

      <TopHeader
        overview={overview}
        userProfile={userProfile}
        wsConnected={wsConnected}
        activeTab={activeTab}
        undercutCount={undercutCount}
        onChangeTab={setActiveTab}
        onOpenXRay={() => {
          setActiveTab('analytics');
          setFocusXRayTrigger((n) => n + 1);
        }}
        onOpenMarkets={() => setActiveTab('markets')}
        onOpenProfile={() => setActiveTab('markets')}
        onNotify={notify}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 pt-3.5 pb-6 lg:pb-10">
        {activeTab === 'scanner' && (
          <ScannerPage
            collections={collections}
            tonUsd={tonUsd}
            refreshTick={refreshTick}
            onSelectListing={openListingDrawer}
            onNotify={notify}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsPage
            collections={collections}
            tonUsd={tonUsd}
            focusXRayTrigger={focusXRayTrigger}
            onXRayResult={handleXRayResult}
            onSelectListing={openListingDrawer}
            onNotify={notify}
          />
        )}

        {activeTab === 'sniper' && (
          <SniperPage
            collections={collections}
            tonUsd={tonUsd}
            refreshTick={refreshTick}
            initialTwinsSeed={twinsSeed}
            onSelectListing={openListingDrawer}
            onNotify={notify}
          />
        )}

        {activeTab === 'portfolio' && (
          <PortfolioPage
            portfolio={portfolio}
            collections={collections}
            tonUsd={tonUsd}
            loading={portfolioLoading}
            onSelectListing={openListingDrawer}
            onReload={async () => {
              await Promise.all([loadPortfolio(), loadOverview()]);
            }}
            onNotify={notify}
          />
        )}

        {activeTab === 'markets' && (
          <MarketsPage
            overview={overview}
            userProfile={userProfile}
            onUserSynced={(user) => {
              setUserProfile(user);
              loadOverview();
              loadPortfolio();
              setRefreshTick((t) => t + 1);
            }}
            onSettingsSaved={loadOverview}
            onNotify={notify}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onChange={setActiveTab}
        undercutCount={undercutCount}
      />

      <NftDetailDrawer
        item={drawerItem}
        recommendation={drawerRec}
        comparableSales={drawerSales}
        tonUsd={tonUsd}
        dryRun={dryRun}
        onClose={closeDrawer}
        onUpdateItem={handleUpdateDrawerItem}
        onBuy={handleBuyListing}
        onMakeOffer={handleMakeOffer}
        onAddPortfolio={handleAddToPortfolio}
        onFindTwins={(nft) => {
          const model = nft.attributes?.find((a) => a.type === 'model')?.value;
          const backdrop = nft.attributes?.find((a) => a.type === 'backdrop')?.value;
          const symbol = nft.attributes?.find((a) => a.type === 'symbol')?.value;
          const q = nft.number > 0 ? `${nft.collection_name} #${nft.number}` : nft.collection_name;
          setDrawerItem(null);
          setTwinsSeed({
            query: q,
            collection: nft.short_name || nft.collection_name,
            model,
            backdrop,
            symbol,
            nonce: Date.now(),
          });
          setActiveTab('sniper');
        }}
        onNotify={notify}
      />
    </div>
  );
};

export default App;
