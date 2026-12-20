import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Copy,
  Crosshair,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AnalyzedListing,
  CollectionSummary,
  CreateSniperRulePayload,
  OfferRadarItem,
  SniperRule,
  UserOffer,
  VisualTwinsResponse,
} from '../types/api';
import {
  formatTon,
  getMarketMeta,
  haptic,
  openExternalLink,
} from '../utils/format';
import { NftCard } from '../components/NftCard';
import { NftImage } from '../components/NftImage';
import { translateDynamicLabel, useI18n } from '../i18n';

export interface TwinsSeed {
  query: string;
  collection?: string;
  model?: string;
  backdrop?: string;
  symbol?: string;
  nonce: number;
}

interface SniperPageProps {
  collections: CollectionSummary[];
  tonUsd: number;
  refreshTick: number;
  initialTwinsSeed?: TwinsSeed | null;
  onSelectListing: (item: AnalyzedListing) => void;
  onNotify: (title: string, message?: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

type SubTab = 'rules' | 'offers' | 'twins';
type TwinsSort = 'similarity' | 'price_asc' | 'discount_desc';

const ALL_MARKETS = ['portals', 'getgems', 'mrkt', 'tonnel'];
const TWINS_MARKETS = [
  { key: 'all', label: 'Всі' },
  { key: 'portals', label: 'Portals' },
  { key: 'mrkt', label: 'MRKT' },
  { key: 'tonnel', label: 'Tonnel' },
  { key: 'getgems', label: 'Getgems' },
  { key: 'fragment', label: 'Fragment' },
];

function getMarketCollectionUrl(
  market?: string,
  shortName?: string,
  collectionName?: string,
  explicitUrl?: string,
): string {
  if (explicitUrl) return explicitUrl;
  const m = (market || 'portals').toLowerCase();
  const query = encodeURIComponent(collectionName || shortName || '');
  if (m === 'getgems') {
    return `https://getgems.io/search?q=${query}`;
  }
  if (m === 'mrkt') {
    return 'https://t.me/mrkt/app';
  }
  if (m === 'tonnel') {
    return 'https://t.me/tonnel_network_bot/gift';
  }
  if (m === 'fragment') {
    return `https://fragment.com/gifts?query=${query}`;
  }
  return 'https://t.me/portals_market_bot/market';
}

export const SniperPage: React.FC<SniperPageProps> = ({
  collections,
  tonUsd,
  refreshTick,
  initialTwinsSeed,
  onSelectListing,
  onNotify,
}) => {
  const { t, lang } = useI18n();
  const L = useCallback(
    (ua: string, ru: string, en: string) => (lang === 'en' ? en : lang === 'ru' ? ru : ua),
    [lang],
  );
  const [subTab, setSubTab] = useState<SubTab>(() => (initialTwinsSeed ? 'twins' : 'rules'));

  // Data
  const [rules, setRules] = useState<SniperRule[]>([]);
  const [offers, setOffers] = useState<UserOffer[]>([]);
  const [radar, setRadar] = useState<OfferRadarItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshingRadar, setRefreshingRadar] = useState(false);

  // Visual 1:1 Twins Finder
  const [twinsQuery, setTwinsQuery] = useState<string>('');
  const [twinsSort, setTwinsSort] = useState<TwinsSort>('similarity');
  const [twinsMarket, setTwinsMarket] = useState<string>('all');
  const [twinsLoading, setTwinsLoading] = useState<boolean>(false);
  const [twinsError, setTwinsError] = useState<string>('');
  const [twinsResult, setTwinsResult] = useState<VisualTwinsResponse | null>(null);
  const [lastTwinsParams, setLastTwinsParams] = useState<{
    query?: string;
    collection?: string;
    model?: string;
    backdrop?: string;
    symbol?: string;
  } | null>(null);

  // Create Rule Modal
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleForm, setRuleForm] = useState<CreateSniperRulePayload>({
    name: '',
    collection_short_name: '',
    collection_name: 'Всі колекції',
    model_filter: '',
    backdrop_filter: '',
    max_price: 50,
    min_discount_percent: 15,
    rare_combo_only: false,
    monochrome_only: false,
    markets: ['portals', 'getgems', 'mrkt', 'tonnel'],
    mode: 'alert',
    enabled: true,
  });

  // Create Offer Modal
  const [offerTarget, setOfferTarget] = useState<OfferRadarItem | null>(null);
  const [offerBid, setOfferBid] = useState('25');
  const [offerMaxBid, setOfferMaxBid] = useState('28');
  const [offerMarket, setOfferMarket] = useState('portals');
  const [offerAutoOutbid, setOfferAutoOutbid] = useState(true);
  const [savingOffer, setSavingOffer] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesRes, offersRes] = await Promise.all([
        api.getSniperRules().catch(() => ({ rules: [] })),
        api.getOffers().catch(() => ({ offers: [], radar: [] })),
      ]);
      setRules(rulesRes.rules || []);
      setOffers(offersRes.offers || []);
      setRadar(offersRes.radar || []);
    } finally {
      setLoading(false);
    }
  }, []);

  const runTwinsSearch = useCallback(
    async (
      params: {
        query?: string;
        collection?: string;
        model?: string;
        backdrop?: string;
        symbol?: string;
      },
      sortOverride?: TwinsSort,
    ) => {
      const q = (params.query || '').trim();
      if (!q && !params.collection && !params.model) {
        onNotify(
          L('Введіть подарунок для пошуку', 'Введите подарок для поиска', 'Enter a gift to search'),
          L('Посилання, назва + номер або модель', 'Ссылка, название + номер или модель', 'Link, name + number, or model'),
          'warning',
        );
        return;
      }
      setTwinsLoading(true);
      setTwinsError('');
      setLastTwinsParams(params);
      try {
        const res = await api.searchVisualTwins({
          ...params,
          query: q,
          sort: sortOverride || twinsSort,
          limit: 60,
        });
        setTwinsResult(res);
        setTwinsMarket('all');
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : L(
                'Не вдалося знайти подарунок або двійників. Спробуйте інший запит.',
                'Не удалось найти подарок или двойников. Попробуйте другой запрос.',
                'Could not find the gift or twins. Try another query.',
              );
        setTwinsError(msg);
        setTwinsResult(null);
      } finally {
        setTwinsLoading(false);
      }
    },
    [L, onNotify, twinsSort],
  );

  useEffect(() => {
    if (!initialTwinsSeed) return;
    setSubTab('twins');
    setTwinsQuery(initialTwinsSeed.query);
    runTwinsSearch(
      {
        query: initialTwinsSeed.query,
        collection: initialTwinsSeed.collection,
        model: initialTwinsSeed.model,
        backdrop: initialTwinsSeed.backdrop,
        symbol: initialTwinsSeed.symbol,
      },
      'similarity',
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTwinsSeed?.nonce]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshTick]);

  const handleToggleRule = async (rule: SniperRule) => {
    haptic('light');
    const next = !rule.enabled;
    setRules((prev) =>
      prev.map((r) => (String(r.id) === String(rule.id) ? { ...r, enabled: next } : r)),
    );
    try {
      const res = await api.updateSniperRule(rule.id, { enabled: next });
      const serverRule =
        res?.rule || (res && 'id' in res && res.id !== undefined ? (res as SniperRule) : null);
      setRules((prev) =>
        prev.map((r) =>
          String(r.id) === String(rule.id)
            ? serverRule
              ? { ...r, ...serverRule, enabled: next }
              : { ...r, enabled: next }
            : r,
        ),
      );
      onNotify(
        next
          ? L('Правило активовано', 'Правило активировано', 'Rule enabled')
          : L('Правило призупинено', 'Правило приостановлено', 'Rule paused'),
        rule.name,
        next ? 'success' : 'info',
      );
    } catch {
      setRules((prev) =>
        prev.map((r) => (String(r.id) === String(rule.id) ? { ...r, enabled: !next } : r)),
      );
      onNotify(
        L('Помилка оновлення правила', 'Ошибка обновления правила', 'Failed to update rule'),
        undefined,
        'error',
      );
    }
  };

  const handleDeleteRule = async (rule: SniperRule) => {
    haptic('warning');
    try {
      await api.deleteSniperRule(rule.id);
      setRules((prev) => prev.filter((r) => String(r.id) !== String(rule.id)));
      onNotify(L('Правило видалено', 'Правило удалено', 'Rule deleted'), rule.name, 'info');
    } catch (err) {
      onNotify(
        L('Не вдалося видалити правило', 'Не удалось удалить правило', 'Failed to delete rule'),
        err instanceof Error ? err.message : '',
        'error',
      );
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleForm.name.trim()) {
      onNotify(L('Вкажіть назву правила', 'Укажите название правила', 'Enter a rule name'), undefined, 'warning');
      return;
    }
    setSavingRule(true);
    try {
      const res = await api.createSniperRule(ruleForm);
      const createdRule =
        res?.rule || (res && 'id' in res && res.id !== undefined ? (res as SniperRule) : null);
      if (createdRule && createdRule.id !== undefined) {
        setRules((prev) => [
          createdRule,
          ...prev.filter((r) => String(r.id) !== String(createdRule.id)),
        ]);
      } else {
        const fresh = await api.getSniperRules().catch(() => ({ rules: [] }));
        setRules(fresh.rules || []);
      }
      setShowRuleModal(false);
      setRuleForm({
        name: '',
        collection_short_name: '',
        collection_name: 'Всі колекції',
        model_filter: '',
        backdrop_filter: '',
        max_price: 50,
        min_discount_percent: 15,
        rare_combo_only: false,
        monochrome_only: false,
        markets: ['portals', 'getgems', 'mrkt', 'tonnel'],
        mode: 'alert',
        enabled: true,
      });
      onNotify(
        L('Нове правило створено', 'Новое правило создано', 'New rule created'),
        L('Снайпер почав моніторинг маркетів', 'Снайпер начал мониторинг маркетов', 'Sniper started monitoring markets'),
        'success',
      );
    } catch (err) {
      onNotify(
        L('Помилка створення правила', 'Ошибка создания правила', 'Failed to create rule'),
        err instanceof Error ? err.message : '',
        'error',
      );
    } finally {
      setSavingRule(false);
    }
  };

  const toggleRuleMarket = (m: string) => {
    setRuleForm((prev) => {
      const exists = prev.markets.includes(m);
      const next = exists
        ? prev.markets.filter((x) => x !== m)
        : [...prev.markets, m];
      return { ...prev, markets: next.length > 0 ? next : [m] };
    });
  };

  const handleRefreshRadar = async () => {
    haptic('light');
    setRefreshingRadar(true);
    try {
      const offersRes = await api.getOffers();
      setOffers(offersRes.offers || []);
      setRadar(offersRes.radar || []);
      onNotify(
        L('Радар оферів оновлено', 'Радар офферов обновлен', 'Offer radar refreshed'),
        L('Актуальні Bid-Ask спреди завантажено', 'Актуальные Bid-Ask спреды загружены', 'Latest Bid-Ask spreads loaded'),
        'info',
      );
    } catch {
      onNotify(
        L('Не вдалося оновити радар', 'Не удалось обновить радар', 'Failed to refresh radar'),
        undefined,
        'error',
      );
    } finally {
      setRefreshingRadar(false);
    }
  };

  const handleSelectRadarItem = async (item: OfferRadarItem) => {
    haptic('light');
    if (item.sample_listing) {
      onSelectListing(item.sample_listing);
      return;
    }
    try {
      const query = item.collection_name || item.collection_short_name || item.short_name || '';
      const res = await api.runXRay(query);
      if (res?.item) {
        onSelectListing(res.item);
      }
    } catch {
      onNotify(
        L('Не вдалося завантажити деталі лота', 'Не удалось загрузить детали лота', 'Failed to load listing details'),
        item.collection_name,
        'warning',
      );
    }
  };

  const openOfferModal = (item: OfferRadarItem) => {
    haptic('light');
    const suggestedBid =
      item.suggested_offer ??
      item.recommended_bid ??
      Number(((item.best_offer || item.floor_price * 0.85 || 1) + 0.1).toFixed(2));
    setOfferTarget(item);
    setOfferBid(suggestedBid.toFixed(2));
    setOfferMaxBid((suggestedBid * 1.1).toFixed(2));
    setOfferMarket(item.market || 'portals');
    setOfferAutoOutbid(true);
  };

  const handleCreateOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offerTarget) return;
    setSavingOffer(true);
    const shortName =
      offerTarget.collection_short_name ||
      offerTarget.short_name ||
      offerTarget.collection_name.toLowerCase().replace(/[^a-z0-9]/g, '');
    try {
      await api.createOffer({
        collection_short_name: shortName,
        collection_name: offerTarget.collection_name,
        market: offerMarket,
        bid_price: Number(offerBid),
        max_bid: Number(offerMaxBid),
        auto_outbid: offerAutoOutbid,
      });
      setOfferTarget(null);
      await loadAll();
      onNotify(
        L('Офер розміщено!', 'Оффер размещен!', 'Offer placed!'),
        `${offerTarget.collection_name} · ${offerBid} TON`,
        'success',
      );
    } catch (err) {
      onNotify(
        L('Помилка розміщення офера', 'Ошибка размещения оффера', 'Failed to place offer'),
        err instanceof Error ? err.message : '',
        'error',
      );
    } finally {
      setSavingOffer(false);
    }
  };

  const handleOutbid = async (offer: UserOffer) => {
    haptic('medium');
    try {
      const res = await api.outbidOffer(offer.id, 0.1);
      await loadAll();
      onNotify(
        L('Ставку підвищено на +0.1 TON', 'Ставка повышена на +0.1 TON', 'Bid increased by +0.1 TON'),
        res.message || `${offer.collection_name}`,
        'success',
      );
    } catch (err) {
      onNotify(
        L('Не вдалося перебити офер', 'Не удалось перебить оффер', 'Failed to outbid offer'),
        err instanceof Error ? err.message : '',
        'error',
      );
    }
  };

  const handleDeleteOffer = async (offer: UserOffer) => {
    haptic('light');
    try {
      await api.deleteOffer(offer.id);
      setOffers((prev) => prev.filter((o) => o.id !== offer.id));
      onNotify(L('Офер скасовано', 'Оффер отменен', 'Offer cancelled'), offer.collection_name, 'info');
    } catch (err) {
      onNotify(
        L('Помилка скасування', 'Ошибка отмены', 'Failed to cancel'),
        err instanceof Error ? err.message : '',
        'error',
      );
    }
  };

  const filteredTwins = useMemo(() => {
    const list = twinsResult?.items || [];
    const byMarket =
      twinsMarket === 'all'
        ? list
        : list.filter((it) => (it.market || '').toLowerCase() === twinsMarket);
    const copy = [...byMarket];
    if (twinsSort === 'price_asc') {
      copy.sort((a, b) => a.price - b.price || (b.similarity_percent ?? 0) - (a.similarity_percent ?? 0));
    } else if (twinsSort === 'discount_desc') {
      copy.sort(
        (a, b) =>
          b.discount_percent - a.discount_percent ||
          (b.similarity_percent ?? 0) - (a.similarity_percent ?? 0),
      );
    } else {
      copy.sort((a, b) => (b.similarity_percent ?? 0) - (a.similarity_percent ?? 0) || a.price - b.price);
    }
    return copy;
  }, [twinsResult, twinsMarket, twinsSort]);

  return (
    <div className="space-y-4 pb-4">
      {/* Segmented Sub-tabs */}
      <div className="ton-card rounded-2xl p-1.5 w-full grid grid-cols-3 gap-1.5">
        {(
          [
            ['rules', t('sniper.tab_rules'), rules.filter((r) => r.enabled).length, Crosshair],
            ['offers', t('sniper.tab_offers'), offers.length, Zap],
            ['twins', t('sniper.tab_twins'), twinsResult?.total ?? 0, Copy],
          ] as const
        ).map(([key, label, count, Icon]) => {
          const active = subTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                haptic('light');
                setSubTab(key);
              }}
              className={`py-2 px-2 rounded-xl text-[11.5px] font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                active
                  ? 'ton-btn-primary text-white'
                  : 'text-[#0B1120] hover:bg-[#F4F7FB]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
              {count > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                    active ? 'bg-white/25 text-white' : 'bg-[#E8F5FE] text-[#0077C8]'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: SNIPER RULES */}
      {subTab === 'rules' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <div>
              <h2 className="font-display text-[15px] font-extrabold text-[#0B1120]">
                {t('sniper.rules_title')}
              </h2>
              <p className="text-[11px] text-[#64748B]">
                {t('sniper.rules_subtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                haptic('light');
                setShowRuleModal(true);
              }}
              className="ton-btn-primary h-9 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{t('sniper.new_rule')}</span>
            </button>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="ton-card rounded-2xl p-4 h-32 animate-pulse bg-white" />
              ))}
            </div>
          ) : rules.length === 0 ? (
            <div className="ton-card rounded-2xl p-8 text-center max-w-md mx-auto">
              <div className="w-11 h-11 rounded-2xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center mx-auto mb-2">
                <Crosshair className="w-5 h-5 text-[#0098EA]" />
              </div>
              <p className="text-sm font-bold text-[#0B1120]">{t('sniper.rules_empty_title')}</p>
              <p className="text-xs text-[#64748B] mt-1">
                {t('sniper.rules_empty_desc')}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className={`ton-card rounded-2xl p-3.5 flex flex-col justify-between transition-opacity ${
                    rule.enabled ? 'opacity-100' : 'opacity-65'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-[13.5px] font-extrabold text-[#0B1120] truncate">
                            {rule.name}
                          </h3>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-extrabold border ${
                              rule.mode === 'autobuy'
                                ? 'bg-[#0077C8] text-white border-[#0077C8]'
                                : 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]'
                            }`}
                          >
                            {rule.mode === 'autobuy' ? (
                              <>
                                <Zap className="w-2.5 h-2.5" />
                                {t('sniper.autobuy')}
                              </>
                            ) : (
                              <>
                                <Bell className="w-2.5 h-2.5" />
                                {t('sniper.tg_alert')}
                              </>
                            )}
                          </span>
                        </div>
                        <p className="text-[11.5px] font-semibold text-[#334155] mt-1">
                          {!rule.collection_name || rule.collection_name === 'Всі колекції'
                            ? L('Всі колекції', 'Все коллекции', 'All collections')
                            : rule.collection_name}
                          {rule.model_filter
                            ? ` · ${L('Модель', 'Модель', 'Model')}: ${rule.model_filter}`
                            : ''}
                          {rule.backdrop_filter
                            ? ` · ${L('Фон', 'Фон', 'Backdrop')}: ${rule.backdrop_filter}`
                            : ''}
                        </p>
                        {rule.monochrome_only && (
                          <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-md bg-[#0B1120] text-white text-[10px] font-bold">
                            {t('sniper.monochrome_only')}
                          </span>
                        )}
                      </div>

                      {/* ON/OFF Switch */}
                      <button
                        type="button"
                        onClick={() => handleToggleRule(rule)}
                        className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                          rule.enabled ? 'bg-[#0098EA]' : 'bg-[#CBD5E1]'
                        }`}
                      >
                        <span
                          className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                            rule.enabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Conditions Row */}
                    <div className="flex flex-wrap items-center gap-1.5 mt-2.5 text-[10.5px] tabular-nums">
                      <span className="px-2 py-0.5 rounded-lg bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] font-bold">
                        {L('Дисконт', 'Дисконт', 'Discount')} ≥ {rule.min_discount_percent}%
                      </span>
                      {rule.max_price && (
                        <span className="px-2 py-0.5 rounded-lg bg-[#F8FAFC] text-[#0B1120] font-bold border border-[#E2E8F0]">
                          {L('До', 'До', 'Max')} {formatTon(rule.max_price, 1)} TON
                        </span>
                      )}
                      {rule.rare_combo_only && (
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-lg bg-[#E8F5FE] text-[#0077C8] font-bold border border-[#BAE3FC]">
                          <Sparkles className="w-3 h-3" />
                          {t('sniper.combo_only')}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Markets + Delete */}
                  <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-[#F1F5F9]">
                    <div className="flex items-center gap-1 flex-wrap">
                      {(rule.markets || []).map((m) => {
                        const meta = getMarketMeta(m);
                        return (
                          <span
                            key={m}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${meta.bg} ${meta.text} ${meta.border}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                            {meta.label}
                          </span>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDeleteRule(rule)}
                      className="p-1.5 rounded-lg text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                      title={L('Видалити правило', 'Удалить правило', 'Delete rule')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: OFFER RADAR & MY OFFERS */}
      {subTab === 'offers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Active User Offers */}
          <section className="lg:col-span-5 space-y-2.5">
            <h2 className="font-display text-[14px] font-extrabold text-[#0B1120] px-0.5">
              {t('sniper.my_offers', { count: offers.length })}
            </h2>
            {offers.length === 0 ? (
              <div className="ton-card rounded-2xl p-5 text-center text-xs text-[#64748B]">
                {t('sniper.offers_empty')}
              </div>
            ) : (
              <div className="space-y-2.5">
                {offers.map((offer) => {
                  const mMeta = getMarketMeta(offer.market);
                  const marketUrl = getMarketCollectionUrl(
                    offer.market,
                    offer.collection_short_name,
                    offer.collection_name,
                    offer.market_url,
                  );
                  return (
                    <div key={offer.id} className="ton-card rounded-2xl p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-10 h-10 rounded-xl overflow-hidden bg-[#F4F7FB] border border-[#E2E8F0] shrink-0">
                            <NftImage
                              src={offer.photo_url}
                              alt={offer.collection_name}
                              collectionName={offer.collection_name}
                              shortName={offer.collection_short_name}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-[13px] font-extrabold text-[#0B1120] truncate">
                                {offer.collection_name}
                              </p>
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${mMeta.bg} ${mMeta.text} ${mMeta.border}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${mMeta.dot}`} />
                                {mMeta.label}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#64748B] tabular-nums">
                              {L('Ваш офер', 'Ваш оффер', 'Your offer')}:{' '}
                              <strong className="text-[#0098EA]">
                                {formatTon(offer.bid_price)} TON
                              </strong>{' '}
                              · {L('Макс', 'Макс', 'Max')}: {formatTon(offer.max_bid)} TON
                            </p>
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 border ${
                            offer.status === 'outbid'
                              ? 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]'
                              : 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]'
                          }`}
                        >
                          {offer.status === 'outbid' ? t('sniper.outbid_status') : t('sniper.top1_status')}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOutbid(offer)}
                          className="flex-1 h-9 rounded-xl bg-[#E8F5FE] hover:bg-[#D4ECFD] border border-[#BAE3FC] text-[#0077C8] text-[11px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Zap className="w-3.5 h-3.5" />
                          <span>{t('sniper.outbid_btn')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            haptic('light');
                            openExternalLink(marketUrl);
                          }}
                          className="h-9 px-2.5 rounded-xl bg-[#F8FAFC] hover:bg-[#E8F5FE] border border-[#E2E8F0] hover:border-[#BAE3FC] text-[#0B1120] hover:text-[#0077C8] text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <span>{t('sniper.to_market')}</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOffer(offer)}
                          className="h-9 px-2.5 rounded-xl bg-[#F8FAFC] hover:bg-[#FEF2F2] border border-[#E2E8F0] hover:border-[#FECACA] text-[#334155] hover:text-[#DC2626] text-[11px] font-bold cursor-pointer transition-colors"
                        >
                          {t('sniper.cancel')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Bid-Ask Spread Offer Radar */}
          <section className="lg:col-span-7 space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div>
                <h2 className="font-display text-[14px] font-extrabold text-[#0B1120]">
                  {t('sniper.radar_title')}
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  {t('sniper.radar_subtitle')}
                </p>
              </div>
              <button
                type="button"
                disabled={refreshingRadar}
                onClick={handleRefreshRadar}
                className="h-8 px-2.5 rounded-xl bg-[#E8F5FE] hover:bg-[#D4ECFD] border border-[#BAE3FC] text-[#0077C8] text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingRadar ? 'animate-spin' : ''}`} />
                <span>{t('sniper.refresh_radar')}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {radar.map((item) => {
                const shortName = item.collection_short_name || item.short_name || item.collection_name;
                const suggestedBid =
                  item.suggested_offer ??
                  item.recommended_bid ??
                  Number(((item.best_offer || 0) + 0.1).toFixed(2));
                const spreadPct = Number(item.bid_ask_spread_percent ?? 0);
                const estProfit = item.est_net_profit_ton ?? item.est_profit_ton;

                return (
                  <div
                    key={shortName}
                    onClick={() => handleSelectRadarItem(item)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectRadarItem(item);
                      }
                    }}
                    className="ton-card ton-card-hover rounded-2xl p-3 flex items-center justify-between gap-2.5 cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-11 h-11 rounded-xl overflow-hidden bg-[#F4F7FB] border border-[#E2E8F0] shrink-0">
                        <NftImage
                          src={item.photo_url || item.sample_listing?.photo_url}
                          alt={item.collection_name}
                          collectionName={item.collection_name}
                          shortName={shortName}
                          modelName={item.sample_listing?.attributes?.find((a) => a.type === 'model')?.value}
                          backdropName={item.sample_listing?.attributes?.find((a) => a.type === 'backdrop')?.value}
                          symbolName={item.sample_listing?.attributes?.find((a) => a.type === 'symbol')?.value}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] font-extrabold text-[#0B1120] truncate">
                          {item.collection_name}
                          {item.sample_listing?.number ? (
                            <span className="text-[#64748B] font-bold">
                              {' '}#{item.sample_listing.number}
                            </span>
                          ) : null}
                        </p>
                        <div className="flex items-center gap-1.5 text-[10.5px] text-[#64748B] tabular-nums mt-0.5 flex-wrap">
                          <span>{L('Флор', 'Флор', 'Floor')}: {formatTon(item.floor_price)}</span>
                          <span>·</span>
                          <span>{L('Офер', 'Оффер', 'Offer')}: {formatTon(item.best_offer)}</span>
                          <span>·</span>
                          <span className="text-[#0077C8] font-bold">
                            {L('Рек', 'Рек', 'Rec')}: {formatTon(suggestedBid)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 mt-1 flex-wrap">
                          <span className="inline-block px-1.5 py-0.5 rounded bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] text-[10px] font-extrabold tabular-nums">
                            {L('Спред', 'Спред', 'Spread')} {spreadPct.toFixed(1)}% · {L('Лікв.', 'Ликв.', 'Liq.')} {item.liquidity_score}
                          </span>
                          {typeof estProfit === 'number' && estProfit > 0 && (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-[#F0F8FF] text-[#0098EA] border border-[#BAE3FC] text-[10px] font-extrabold tabular-nums">
                              +{formatTon(estProfit)} TON
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openOfferModal(item);
                      }}
                      className="ton-btn-primary h-9 px-3 rounded-xl text-[11px] font-bold shrink-0 cursor-pointer"
                    >
                      {t('sniper.offer_btn')}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: VISUAL 1:1 TWINS FINDER (SAME CARD GRID & DRAWER AS SCANNER) */}
      {subTab === 'twins' && (
        <div className="space-y-3.5">
          {/* Universal Gift Input Card */}
          <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-2.5">
            <h2 className="font-display text-[15px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
              <Copy className="w-4 h-4 text-[#0098EA]" />
              {L('Пошук двійника 1 в 1 по вигляду', 'Поиск двойника 1 в 1 по виду', '1:1 Visual Twins Finder')}
            </h2>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                haptic('light');
                runTwinsSearch({ query: twinsQuery });
              }}
              className="flex items-center gap-2"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={twinsQuery}
                  onChange={(e) => setTwinsQuery(e.target.value)}
                  placeholder={L(
                    'Посилання, назва #номер або модель...',
                    'Ссылка, название #номер или модель...',
                    'Link, name #number or model...',
                  )}
                  className="w-full h-10 pl-9 pr-8 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] focus:border-[#0098EA] focus:bg-white text-xs font-semibold text-[#0B1120] placeholder:text-[#94A3B8] focus:outline-none transition-colors"
                />
                {twinsQuery && (
                  <button
                    type="button"
                    onClick={() => setTwinsQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#334155] cursor-pointer"
                    aria-label={L('Очистити', 'Очистить', 'Clear')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={twinsLoading}
                className="ton-btn-primary h-10 px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
              >
                {twinsLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{L('Пошук...', 'Поиск...', 'Searching...')}</span>
                  </>
                ) : (
                  <>
                    <Search className="w-3.5 h-3.5" />
                    <span>{L('Знайти', 'Найти', 'Find')}</span>
                  </>
                )}
              </button>
            </form>
          </section>

          {/* Error Banner */}
          {twinsError && (
            <div className="ton-card rounded-2xl p-4 border-[#FECACA] bg-[#FEF2F2]/60 text-xs font-bold text-[#B91C1C]">
              {twinsError}
            </div>
          )}

          {/* Loading Skeleton — Matches Scanner Grid */}
          {twinsLoading && (
            <div className="space-y-3">
              <div className="ton-card rounded-2xl p-4 animate-pulse space-y-2">
                <div className="h-4 bg-[#E2E8F0] rounded w-1/3" />
                <div className="h-3 bg-[#F1F5F9] rounded w-2/3" />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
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
            </div>
          )}

          {/* Empty State before first search */}
          {!twinsLoading && !twinsResult && !twinsError && (
            <div className="ton-card rounded-2xl p-7 text-center max-w-lg mx-auto space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center mx-auto">
                <Copy className="w-5 h-5 text-[#0098EA]" />
              </div>
              <p className="text-sm font-extrabold text-[#0B1120]">
                {L(
                  'Знайдіть двійників будь-якого подарунка 1 в 1',
                  'Найдите двойников любого подарка 1 в 1',
                  'Find 1:1 visual twins for any gift',
                )}
              </p>
              <p className="text-xs text-[#64748B] leading-relaxed">
                {L(
                  'Введіть назву, номер, модель або посилання на NFT вище — GiftKit просканує Portals, MRKT, Tonnel, Getgems і Fragment, покаже попит та всі найсхожіші лоти по вигляду.',
                  'Введите название, номер, модель или ссылку на NFT выше — GiftKit просканирует Portals, MRKT, Tonnel, Getgems и Fragment, покажет спрос и все самые похожие лоты по виду.',
                  'Enter a gift name, number, model, or NFT link above — GiftKit scans Portals, MRKT, Tonnel, Getgems, and Fragment to show demand and the closest visual matches.',
                )}
              </p>
            </div>
          )}

          {/* Results: Target Gift + Demand Pulse + Scanner-Identical Twins Grid */}
          {!twinsLoading && twinsResult && (
            <div className="space-y-3.5">
              {/* Target NFT + Demand Pulse Row */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                {/* Resolved Target Gift Card (clickable -> opens exact same NftDetailDrawer!) */}
                <button
                  type="button"
                  onClick={() => {
                    haptic('light');
                    onSelectListing(twinsResult.target);
                  }}
                  className="lg:col-span-5 ton-card ton-card-hover rounded-2xl p-3 flex items-center gap-3 text-left cursor-pointer border-[#BAE3FC] bg-gradient-to-br from-white to-[#F4F9FF]"
                >
                  <div className="w-20 h-20 rounded-2xl overflow-hidden bg-[#F4F7FB] border border-[#E2E8F0] shrink-0">
                    <NftImage
                      src={twinsResult.target.photo_url}
                      alt={`${twinsResult.target.collection_name} #${twinsResult.target.number}`}
                      collectionName={twinsResult.target.collection_name}
                      shortName={twinsResult.target.short_name}
                      modelName={twinsResult.target_traits.model}
                      backdropName={twinsResult.target_traits.backdrop}
                      symbolName={twinsResult.target_traits.symbol}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded-md bg-[#0098EA] text-white text-[9.5px] font-extrabold">
                        {L('ОРИГІНАЛ', 'ОРИГИНАЛ', 'ORIGINAL')}
                      </span>
                      <span className="text-[10.5px] font-bold text-[#64748B] tabular-nums">
                        {formatTon(twinsResult.target.price)} TON
                      </span>
                    </div>
                    <h3 className="font-display text-[15px] font-extrabold text-[#0B1120] truncate">
                      {twinsResult.target.collection_name}{' '}
                      <span className="text-[#0098EA] tabular-nums">
                        #{twinsResult.target.number}
                      </span>
                    </h3>
                    <div className="flex items-center gap-1 flex-wrap">
                      {twinsResult.target_traits.model && (
                        <span className="px-1.5 py-0.5 rounded-md bg-[#E8F5FE] text-[#0077C8] text-[10px] font-bold truncate max-w-full">
                          {twinsResult.target_traits.model}
                        </span>
                      )}
                      {twinsResult.target_traits.backdrop && (
                        <span className="px-1.5 py-0.5 rounded-md bg-[#F4F7FB] border border-[#E2E8F0] text-[#334155] text-[10px] font-bold truncate max-w-full">
                          {twinsResult.target_traits.backdrop}
                        </span>
                      )}
                      {twinsResult.target_traits.symbol && (
                        <span className="px-1.5 py-0.5 rounded-md bg-[#F4F7FB] border border-[#E2E8F0] text-[#64748B] text-[10px] font-semibold truncate max-w-full">
                          {twinsResult.target_traits.symbol}
                        </span>
                      )}
                    </div>
                  </div>
                </button>

                {/* Demand & Pricing Summary */}
                <div className="lg:col-span-7 ton-card rounded-2xl p-3.5 flex flex-col justify-between gap-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-extrabold text-[#0B1120] inline-flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-[#0098EA]" />
                      {L('Попит на цей вигляд', 'Спрос на этот вид', 'Demand for this look')}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-lg bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] text-[10.5px] font-extrabold">
                        {translateDynamicLabel(twinsResult.demand.demand_label, lang)}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] text-[10.5px] font-bold tabular-nums">
                        {twinsResult.demand.sales_24h} {L('прод/24г', 'прод/24ч', 'sales/24h')}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 tabular-nums">
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1.5">
                      <p className="text-[9.5px] font-bold text-[#64748B]">
                        {L('Двійників', 'Двойников', 'Twins')}
                      </p>
                      <p className="text-[13px] font-extrabold text-[#0B1120]">
                        {twinsResult.demand.total_twins}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1.5">
                      <p className="text-[9.5px] font-bold text-[#64748B]">
                        {L('Від (мін)', 'От (мин)', 'Min price')}
                      </p>
                      <p className="text-[13px] font-extrabold text-[#0098EA]">
                        {formatTon(twinsResult.demand.min_price, 1)} TON
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1.5">
                      <p className="text-[9.5px] font-bold text-[#64748B]">
                        {L('Медіана', 'Медиана', 'Median')}
                      </p>
                      <p className="text-[13px] font-extrabold text-[#0B1120]">
                        {formatTon(twinsResult.demand.median_price, 1)} TON
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#E8F5FE]/65 border border-[#BAE3FC] px-2.5 py-1.5">
                      <p className="text-[9.5px] font-bold text-[#0077C8]">
                        {L('Швидк. ціна', 'Быстр. цена', 'Fast sell')}
                      </p>
                      <p className="text-[13px] font-extrabold text-[#0077C8]">
                        {formatTon(twinsResult.demand.recommended_sell, 1)} TON
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] font-medium text-[#334155] leading-snug">
                    {translateDynamicLabel(twinsResult.demand.demand_summary, lang)}
                  </p>
                </div>
              </div>

              {/* Filter & Sort Bar (Same Feel as Scanner) */}
              <div className="ton-card rounded-2xl p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {TWINS_MARKETS.map((m) => {
                    const active = twinsMarket === m.key;
                    const mCount =
                      m.key === 'all'
                        ? twinsResult.items.length
                        : twinsResult.items.filter(
                            (it) => (it.market || '').toLowerCase() === m.key,
                          ).length;
                    if (m.key !== 'all' && mCount === 0) return null;
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => {
                          haptic('light');
                          setTwinsMarket(m.key);
                        }}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'ton-btn-primary text-white'
                            : 'bg-[#F4F7FB] text-[#334155] hover:bg-[#E8F5FE] hover:text-[#0077C8]'
                        }`}
                      >
                        {m.key === 'all' ? L('Всі', 'Все', 'All') : m.label}{' '}
                        <span className={active ? 'text-white/85' : 'text-[#64748B]'}>
                          ({mCount})
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-extrabold text-[#0B1120] tabular-nums">
                    {filteredTwins.length} {L('лотів', 'лотов', 'lots')}
                  </span>
                  <select
                    value={twinsSort}
                    onChange={(e) => {
                      const nextSort = e.target.value as TwinsSort;
                      setTwinsSort(nextSort);
                      if (lastTwinsParams) {
                        runTwinsSearch(lastTwinsParams, nextSort);
                      }
                    }}
                    className="h-8 px-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-[#0B1120] text-[11px] font-bold focus:outline-none focus:border-[#0098EA] cursor-pointer"
                  >
                    <option value="similarity">{L('Схожість 1:1', 'Схожесть 1:1', '1:1 Similarity')}</option>
                    <option value="price_asc">{L('Дешевші', 'Дешевле', 'Lowest price')}</option>
                    <option value="discount_desc">{L('Вигода', 'Выгода', 'Best deal')}</option>
                  </select>
                </div>
              </div>

              {/* Exact Scanner NFT Grid — Same Cards & Same Full-Screen Drawer */}
              {filteredTwins.length === 0 ? (
                <div className="ton-card rounded-2xl p-8 text-center max-w-md mx-auto">
                  <p className="text-sm font-bold text-[#0B1120]">
                    {L(
                      'Двійників у продажу зараз не знайдено',
                      'Двойников в продаже сейчас не найдено',
                      'No twins currently listed for sale',
                    )}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1">
                    {L(
                      'Це рідкісний вигляд або спробуйте обрати вкладку «Всі» маркети.',
                      'Это редкий вид или попробуйте выбрать вкладку «Все» маркеты.',
                      'This is a rare look, or try selecting the "All" markets tab.',
                    )}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                  {filteredTwins.map((item) => {
                    const twinStatusPill =
                      item.listing_status === 'offchain_profile' ||
                      item.listing_status === 'offchain_hidden'
                        ? 'Off-chain'
                        : item.listing_status === 'onchain_wallet'
                          ? 'On-chain'
                          : L('На продажі', 'В продаже', 'On sale');
                    return (
                      <NftCard
                        key={item.id}
                        item={item}
                        tonUsd={tonUsd}
                        statusPill={twinStatusPill}
                        onSelect={onSelectListing}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* CREATE RULE MODAL */}
      {showRuleModal && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-6 bg-[#0B1120]/45 backdrop-blur-[2px] animate-fade-in">
          <div className="absolute inset-0" onClick={() => setShowRuleModal(false)} />
          <form
            onSubmit={handleCreateRule}
            className="relative z-10 w-full md:max-w-[520px] max-h-[90vh] overflow-y-auto bg-white rounded-t-[28px] md:rounded-3xl p-4 sm:p-5 space-y-3 animate-sheet-up shadow-2xl border border-[#E2E8F0]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-[#0B1120]">
                {L('Нове правило Снайпера', 'Новое правило Снайпера', 'New Sniper Rule')}
              </h3>
              <button
                type="button"
                onClick={() => setShowRuleModal(false)}
                className="w-8 h-8 rounded-full bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center text-[#334155] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div>
                <label className="block font-bold text-[#334155] mb-1">
                  {L('Назва правила', 'Название правила', 'Rule name')}
                </label>
                <input
                  type="text"
                  required
                  value={ruleForm.name}
                  onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })}
                  placeholder={L(
                    'Напр.: Троянди -20% або Рідкісний Пепе',
                    'Напр.: Розы -20% или Редкий Пепе',
                    'e.g. Roses -20% or Rare Pepe',
                  )}
                  className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-semibold focus:outline-none focus:border-[#0098EA]"
                />
              </div>

              <div>
                <label className="block font-bold text-[#334155] mb-1">
                  {L('Колекція', 'Коллекция', 'Collection')}
                </label>
                <select
                  value={ruleForm.collection_short_name}
                  onChange={(e) => {
                    const short = e.target.value;
                    const found = collections.find((c) => c.short_name === short);
                    setRuleForm({
                      ...ruleForm,
                      collection_short_name: short,
                      collection_name: found ? found.name : 'Всі колекції',
                    });
                  }}
                  className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-semibold focus:outline-none focus:border-[#0098EA]"
                >
                  <option value="">{L('Всі колекції', 'Все коллекции', 'All collections')}</option>
                  {collections.map((c) => (
                    <option key={c.short_name} value={c.short_name}>
                      {c.name} ({L('Флор', 'Флор', 'Floor')} {formatTon(c.floor_price)} TON)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-[#334155] mb-1">
                    {L('Модель (опц.)', 'Модель (опц.)', 'Model (opt.)')}
                  </label>
                  <input
                    type="text"
                    value={ruleForm.model_filter}
                    onChange={(e) => setRuleForm({ ...ruleForm, model_filter: e.target.value })}
                    placeholder="Gold, Quantum..."
                    className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-semibold focus:outline-none focus:border-[#0098EA]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#334155] mb-1">
                    {L('Фон (опц.)', 'Фон (опц.)', 'Backdrop (opt.)')}
                  </label>
                  <input
                    type="text"
                    value={ruleForm.backdrop_filter}
                    onChange={(e) =>
                      setRuleForm({ ...ruleForm, backdrop_filter: e.target.value })
                    }
                    placeholder="Black, Onyx..."
                    className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-semibold focus:outline-none focus:border-[#0098EA]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-[#334155] mb-1">
                    {L('Макс. ціна (TON)', 'Макс. цена (TON)', 'Max price (TON)')}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={ruleForm.max_price ?? ''}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        max_price: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-bold tabular-nums focus:outline-none focus:border-[#0098EA]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#334155] mb-1">
                    {L('Мін. дисконт (%)', 'Мин. дисконт (%)', 'Min discount (%)')}
                  </label>
                  <input
                    type="number"
                    step="1"
                    value={ruleForm.min_discount_percent}
                    onChange={(e) =>
                      setRuleForm({
                        ...ruleForm,
                        min_discount_percent: Number(e.target.value),
                      })
                    }
                    className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-bold tabular-nums focus:outline-none focus:border-[#0098EA]"
                  />
                </div>
              </div>

              {/* Mode */}
              <div>
                <label className="block font-bold text-[#334155] mb-1">
                  {L('Режим реакції', 'Режим реакции', 'Action mode')}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRuleForm({ ...ruleForm, mode: 'alert' })}
                    className={`h-10 rounded-xl font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      ruleForm.mode === 'alert'
                        ? 'bg-[#E8F5FE] border-[#0098EA] text-[#0077C8]'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
                    }`}
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span>{L('Алерт в Telegram', 'Алерт в Telegram', 'Telegram Alert')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRuleForm({ ...ruleForm, mode: 'autobuy' })}
                    className={`h-10 rounded-xl font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      ruleForm.mode === 'autobuy'
                        ? 'bg-[#0098EA] border-[#0098EA] text-white'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>{t('sniper.autobuy')}</span>
                  </button>
                </div>
              </div>

              {/* Markets */}
              <div>
                <label className="block font-bold text-[#334155] mb-1">
                  {L('Маркети', 'Маркеты', 'Markets')}
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {ALL_MARKETS.map((m) => {
                    const checked = ruleForm.markets.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => toggleRuleMarket(m)}
                        className={`py-2 rounded-xl text-[11px] font-bold border cursor-pointer ${
                          checked
                            ? 'bg-[#0098EA] text-white border-[#0098EA]'
                            : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]'
                        }`}
                      >
                        {getMarketMeta(m).label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center justify-between p-3 rounded-xl bg-[#F4F7FB] border border-[#CBD5E1] cursor-pointer">
                <span className="font-bold text-[#0B1120] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#0098EA]" />
                  {L(
                    'Тільки Монохром (в тон фону)',
                    'Только Монохром (в тон фона)',
                    'Monochrome only (tone-on-tone)',
                  )}
                </span>
                <input
                  type="checkbox"
                  checked={ruleForm.monochrome_only}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, monochrome_only: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#0098EA]"
                />
              </label>

              <label className="flex items-center justify-between p-3 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] cursor-pointer">
                <span className="font-bold text-[#0B1120] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#0098EA]" />
                  {L(
                    'Тільки рідкісні комбо (пара трейтів)',
                    'Только редкие комбо (пара трейтов)',
                    'Rare combos only (trait pair)',
                  )}
                </span>
                <input
                  type="checkbox"
                  checked={ruleForm.rare_combo_only}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, rare_combo_only: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#0098EA]"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={savingRule}
              className="w-full ton-btn-primary h-11 rounded-xl font-bold text-sm cursor-pointer disabled:opacity-60"
            >
              {savingRule
                ? L('Збереження...', 'Сохранение...', 'Saving...')
                : L('Створити правило', 'Создать правило', 'Create rule')}
            </button>
          </form>
        </div>
      )}

      {/* CREATE OFFER MODAL */}
      {offerTarget && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-6 bg-[#0B1120]/45 backdrop-blur-[2px] animate-fade-in">
          <div className="absolute inset-0" onClick={() => setOfferTarget(null)} />
          <form
            onSubmit={handleCreateOffer}
            className="relative z-10 w-full md:max-w-[500px] bg-white rounded-t-[28px] md:rounded-3xl p-4 sm:p-5 space-y-3 animate-sheet-up shadow-2xl border border-[#E2E8F0]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold text-[#0B1120]">
                {L('Новий офер', 'Новый оффер', 'New offer')} · {offerTarget.collection_name}
              </h3>
              <button
                type="button"
                onClick={() => setOfferTarget(null)}
                className="w-8 h-8 rounded-full bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center text-[#334155] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl p-2.5 bg-[#E8F5FE] border border-[#BAE3FC] text-[#0077C8] text-xs font-semibold tabular-nums flex justify-between">
              <span>{L('Поточний флор', 'Текущий флор', 'Current floor')}: {formatTon(offerTarget.floor_price)} TON</span>
              <span>{L('Топ офер', 'Топ оффер', 'Top offer')}: {formatTon(offerTarget.best_offer)} TON</span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block font-bold text-[#334155] mb-1">
                  {L('Ваша ставка (TON)', 'Ваша ставка (TON)', 'Your bid (TON)')}
                </label>
                <input
                  type="number"
                  step="0.05"
                  required
                  value={offerBid}
                  onChange={(e) => setOfferBid(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-bold tabular-nums focus:outline-none focus:border-[#0098EA]"
                />
              </div>
              <div>
                <label className="block font-bold text-[#334155] mb-1">
                  {L('Макс. ліміт (TON)', 'Макс. лимит (TON)', 'Max limit (TON)')}
                </label>
                <input
                  type="number"
                  step="0.05"
                  required
                  value={offerMaxBid}
                  onChange={(e) => setOfferMaxBid(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-bold tabular-nums focus:outline-none focus:border-[#0098EA]"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-bold text-[#334155] mb-1">
                {L('Маркет', 'Маркет', 'Market')}
              </label>
              <select
                value={offerMarket}
                onChange={(e) => setOfferMarket(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-bold focus:outline-none focus:border-[#0098EA]"
              >
                {ALL_MARKETS.map((m) => (
                  <option key={m} value={m}>
                    {getMarketMeta(m).label}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-center justify-between p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs cursor-pointer">
              <span className="font-bold text-[#0B1120]">
                {L(
                  'Авто-перебиття конкурентів (+0.1 TON до ліміту)',
                  'Авто-перебитие конкурентов (+0.1 TON до лимита)',
                  'Auto-outbid competitors (+0.1 TON up to limit)',
                )}
              </span>
              <input
                type="checkbox"
                checked={offerAutoOutbid}
                onChange={(e) => setOfferAutoOutbid(e.target.checked)}
                className="w-4 h-4 accent-[#0098EA]"
              />
            </label>

            <button
              type="button"
              onClick={() => {
                haptic('medium');
                openExternalLink(
                  offerTarget.sample_listing?.market_url ||
                    offerTarget.market_url ||
                    getMarketCollectionUrl(
                      offerMarket,
                      offerTarget.collection_short_name || offerTarget.short_name,
                      offerTarget.collection_name,
                      offerTarget.market_url,
                    ),
                );
              }}
              className="w-full ton-btn-primary h-11 rounded-xl font-bold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>
                {L(
                  'Зробити реальний офер на маркеті',
                  'Сделать реальный оффер на маркете',
                  'Place live offer on marketplace',
                )}
              </span>
              <ExternalLink className="w-4 h-4" />
            </button>

            <button
              type="submit"
              disabled={savingOffer}
              className="w-full h-10 rounded-xl bg-[#E8F5FE] hover:bg-[#D4ECFD] border border-[#BAE3FC] text-[#0077C8] text-xs font-extrabold cursor-pointer disabled:opacity-60 transition-colors"
            >
              {savingOffer
                ? L('Збереження...', 'Сохранение...', 'Saving...')
                : L(
                    'Зберегти офер у трекері GiftKit',
                    'Сохранить оффер в трекере GiftKit',
                    'Save offer in GiftKit tracker',
                  )}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
