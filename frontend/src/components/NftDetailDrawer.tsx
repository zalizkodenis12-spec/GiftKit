import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Calculator,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Flame,
  Layers,
  Loader2,
  MessageCircle,
  Palette,
  Share2,
  ShieldAlert,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  User,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import type { AnalyzedListing, NftOwnerResponse, SaleRecord } from '../types/api';
import {
  formatPercent,
  formatTimeAgo,
  formatTon,
  formatUsd,
  getLiquidityColor,
  getMarketMeta,
  getVerdictStyle,
  haptic,
  openExternalLink,
} from '../utils/format';
import { NftImage } from './NftImage';
import { translateDynamicLabel, useI18n } from '../i18n';

interface NftDetailDrawerProps {
  item: AnalyzedListing | null;
  recommendation?: string;
  comparableSales?: SaleRecord[];
  tonUsd: number;
  dryRun: boolean;
  onClose: () => void;
  onUpdateItem?: (item: AnalyzedListing) => void;
  onBuy: (item: AnalyzedListing) => Promise<void>;
  onMakeOffer: (item: AnalyzedListing) => Promise<void>;
  onAddPortfolio: (item: AnalyzedListing) => Promise<void>;
  onFindTwins?: (item: AnalyzedListing) => void;
  onNotify?: (
    title: string,
    message?: string,
    variant?: 'info' | 'success' | 'warning' | 'error',
  ) => void;
}

const TRAIT_LABELS: Record<string, string> = {
  model: 'Модель',
  backdrop: 'Фон',
  symbol: 'Символ',
};

export const NftDetailDrawer: React.FC<NftDetailDrawerProps> = ({
  item,
  recommendation,
  comparableSales,
  tonUsd,
  dryRun,
  onClose,
  onUpdateItem,
  onBuy,
  onMakeOffer,
  onAddPortfolio,
  onFindTwins,
  onNotify,
}) => {
  const { t, lang } = useI18n();
  const L = (ua: string, ru: string, en: string) =>
    lang === 'en' ? en : lang === 'ru' ? ru : ua;
  const [busyAction, setBusyAction] = useState<'buy' | 'offer' | 'portfolio' | null>(null);
  const [targetSell, setTargetSell] = useState<string>('');
  const [visionLoading, setVisionLoading] = useState(false);
  const [visionProvider, setVisionProvider] = useState<string | null>(null);
  const [liveSwatches, setLiveSwatches] = useState<string[]>([]);
  const [ownerCache, setOwnerCache] = useState<Record<string, NftOwnerResponse>>({});
  const [ownerLoading, setOwnerLoading] = useState(false);
  const [offerCopied, setOfferCopied] = useState(false);

  useEffect(() => {
    if (!item) return;
    setTargetSell(item.fair_value.toFixed(2));
    setVisionProvider(null);
    setOfferCopied(false);
    setLiveSwatches((item.color_swatches || []).filter(Boolean).slice(0, 4));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    // Always verify/extract REAL pixel colors from the actual NFT image when opened
    let cancelled = false;
    if (item.photo_url && item.photo_url.startsWith('http')) {
      const modelAttr = item.attributes?.find((a) => a.type === 'model')?.value || '';
      const backdropAttr = item.attributes?.find((a) => a.type === 'backdrop')?.value || '';
      const symbolAttr = item.attributes?.find((a) => a.type === 'symbol')?.value || '';
      api
        .getPixelColors({
          photo_url: item.photo_url,
          model: modelAttr || undefined,
          backdrop: backdropAttr || undefined,
          symbol: symbolAttr || undefined,
        })
        .then((res) => {
          if (cancelled) return;
          if (res.color_swatches && res.color_swatches.length > 0) {
            setLiveSwatches(res.color_swatches.slice(0, 4));
          }
        })
        .catch(() => {
          // keep existing swatches if network fails
        });
    }

    // Live Owner Lookup (cached per item.id)
    if (item.short_name && item.number > 0 && !ownerCache[item.id]) {
      setOwnerLoading(true);
      api
        .getNftOwner(item.short_name, item.number)
        .then((res) => {
          if (cancelled) return;
          setOwnerCache((prev) => ({ ...prev, [item.id]: res }));
        })
        .catch(() => {
          // ignore owner lookup failure
        })
        .finally(() => {
          if (!cancelled) setOwnerLoading(false);
        });
    } else {
      setOwnerLoading(false);
    }

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.photo_url, onClose]);

  if (!item) return null;

  const parsedTargetSell = Number(targetSell) || item.fair_value;
  const calcFeeTon = parsedTargetSell * (item.fee_percent / 100);
  const calcNetProfit = parsedTargetSell - calcFeeTon - item.price;
  const calcRoi = item.price > 0 ? (calcNetProfit / item.price) * 100 : 0;

  const marketMeta = getMarketMeta(item.market);
  const bestSellMeta = getMarketMeta(item.best_sell_market);
  const verdict = getVerdictStyle(item.verdict);
  const salesList =
    comparableSales && comparableSales.length > 0 ? comparableSales : item.recent_sales || [];

  // Owner lookup & Ukrainian direct offer template
  const ownerInfo = ownerCache[item.id];
  const rawOwnerUsername = ownerInfo?.owner_username || item.owner_username || null;
  const cleanOwnerUsername = rawOwnerUsername ? rawOwnerUsername.replace(/^@+/, '').trim() : null;
  const resolvedOwnerAddress = ownerInfo?.owner_address || item.owner_address || null;
  const resolvedNftUrl = ownerInfo?.nft_url || item.nft_url || `https://t.me/nft/${item.tg_id}`;
  const resolvedStatus = (() => {
    if (item.listing_status === 'listed') {
      return {
        label: t('drawer.status_listed'),
        badgeClass: 'bg-[#0098EA] text-white border-[#0098EA]',
      };
    }
    const st = ownerInfo?.ownership_status || item.listing_status || '';
    if (st === 'onchain_wallet') {
      return {
        label: t('drawer.status_onchain_wallet'),
        badgeClass: 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]',
      };
    }
    if (st === 'offchain_profile' || st === 'offchain_hidden') {
      return {
        label: t('drawer.status_offchain_profile'),
        badgeClass: 'bg-[#F4F7FB] text-[#334155] border-[#CBD5E1]',
      };
    }
    return {
      label: t('drawer.status_listed'),
      badgeClass: 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]',
    };
  })();

  const modelName = item.attributes?.find((a) => a.type === 'model')?.value || '';
  const suggestedOffer = (
    item.collection_floor * 0.9 ||
    item.price * 0.85
  ).toFixed(1);
  const isOffchain = Boolean(item.listing_status && item.listing_status !== 'listed');
  const offerText = t('drawer.offer_template', {
    collection: item.collection_name,
    number: item.number,
    model: modelName ? ` (${modelName})` : '',
    price: suggestedOffer,
  });

  const overpayWarningText = item.overpay_warning
    ? translateDynamicLabel(item.overpay_warning, lang)
    : typeof item.overpay_model_percent === 'number' && item.overpay_model_percent >= 15
      ? t('drawer.overpay_warning', { pct: Math.round(item.overpay_model_percent) })
      : null;

  const handleShareGift = () => {
    haptic('light');
    const giftLink = `https://giftkit-ten.vercel.app/g/${item.short_name}/${item.number}`;
    const shareText = t('drawer.share_text', {
      collection: item.collection_name,
      number: item.number,
      price: formatTon(item.price),
      fair: formatTon(item.fair_value || item.collection_floor),
    });
    openExternalLink(
      `https://t.me/share/url?url=${encodeURIComponent(giftLink)}&text=${encodeURIComponent(shareText)}`,
    );
  };

  const handleCopyOfferTemplate = async () => {
    haptic('light');
    try {
      await navigator.clipboard.writeText(offerText);
      setOfferCopied(true);
      onNotify?.(
        L('Текст оферу скопійовано', 'Текст оффера скопирован', 'Offer text copied'),
        L(
          'Вставте його в чат з власником у Telegram',
          'Вставьте его в чат с владельцем в Telegram',
          'Paste it into your Telegram chat with the owner',
        ),
        'success',
      );
      window.setTimeout(() => setOfferCopied(false), 2400);
    } catch {
      onNotify?.(
        L('Не вдалося скопіювати', 'Не удалось скопировать', 'Failed to copy'),
        L('Спробуйте виділити текст вручну', 'Попробуйте выделить текст вручную', 'Try selecting the text manually'),
        'warning',
      );
    }
  };

  const visualScore = typeof item.visual_score === 'number' ? item.visual_score : null;
  const visualScorePct = visualScore !== null ? Math.min(100, Math.max(6, visualScore * 10)) : 0;
  const visualTag = item.visual_tag
    ? translateDynamicLabel(item.visual_tag, lang)
    : visualScore !== null
      ? visualScore >= 8.2
        ? t('drawer.vision_top')
        : visualScore >= 7.0
          ? t('drawer.vision_stylish')
          : t('drawer.vision_standard')
      : 'AI Vision';
  const swatches = (
    liveSwatches.length > 0 ? liveSwatches : item.color_swatches || []
  )
    .filter(Boolean)
    .slice(0, 4);

  const handleAction = async (
    type: 'buy' | 'offer' | 'portfolio',
    fn: (listing: AnalyzedListing) => Promise<void>,
  ) => {
    setBusyAction(type);
    haptic('medium');
    try {
      await fn(item);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunVisionScore = async () => {
    haptic('light');
    setVisionLoading(true);
    try {
      const modelAttr = item.attributes?.find((a) => a.type === 'model')?.value;
      const backdropAttr = item.attributes?.find((a) => a.type === 'backdrop')?.value;
      const symbolAttr = item.attributes?.find((a) => a.type === 'symbol')?.value;

      const res = await api.runVisionScore({
        listing_id: item.id,
        tg_id: item.tg_id,
        photo_url: item.photo_url,
        collection_name: item.collection_name,
        short_name: item.short_name,
        number: item.number,
        model: modelAttr,
        backdrop: backdropAttr,
        symbol: symbolAttr,
      });

      const updated: AnalyzedListing = {
        ...item,
        visual_score: typeof res.visual_score === 'number' ? res.visual_score : item.visual_score,
        visual_tag: res.visual_tag ?? item.visual_tag,
        is_monochrome: res.is_monochrome ?? item.is_monochrome,
        harmony_label: res.harmony_label ?? item.harmony_label,
        color_swatches:
          res.color_swatches && res.color_swatches.length > 0
            ? res.color_swatches
            : item.color_swatches,
        number_pattern: res.number_pattern ?? item.number_pattern,
        number_bonus_percent: res.number_bonus_percent ?? item.number_bonus_percent,
        ai_vision_comment: res.ai_vision_comment || res.comment || item.ai_vision_comment,
      };

      setVisionProvider(res.provider || null);
      onUpdateItem?.(updated);
      onNotify?.(
        L('AI Vision оцінку оновлено', 'Оценка AI Vision обновлена', 'AI Vision score updated'),
        `${L('Оцінка естетики', 'Оценка эстетики', 'Aesthetic score')}: ${(updated.visual_score ?? 0).toFixed(1)} / 10`,
        'success',
      );
    } catch (err) {
      onNotify?.(
        L('Не вдалося виконати AI Vision', 'Не удалось выполнить AI Vision', 'AI Vision failed'),
        err instanceof Error
          ? err.message
          : L('Спробуйте ще раз трохи пізніше', 'Попробуйте ещё раз чуть позже', 'Please try again later'),
        'error',
      );
    } finally {
      setVisionLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-6 bg-[#0B1120]/45 backdrop-blur-[2px] animate-fade-in">
      {/* Backdrop click */}
      <div className="absolute inset-0" onClick={onClose} />

      {/* Mobile Bottom Sheet -> Desktop Centered Modal */}
      <div className="relative z-10 w-full md:max-w-[580px] max-h-[92vh] md:max-h-[88vh] bg-[#F4F7FB] rounded-t-[28px] md:rounded-3xl shadow-[0_-12px_40px_rgba(11,17,32,0.22)] md:shadow-[0_24px_64px_rgba(11,17,32,0.24)] border border-transparent md:border-[#E2E8F0] flex flex-col overflow-hidden animate-sheet-up">
        {/* Grab handle & Top Bar */}
        <div className="bg-white border-b border-[#E2E8F0] px-4 pt-2.5 md:pt-3.5 pb-3 shrink-0">
          <div className="w-10 h-1 bg-[#CBD5E1] rounded-full mx-auto mb-2.5 md:hidden" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold border ${marketMeta.bg} ${marketMeta.text} ${marketMeta.border}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${marketMeta.dot}`} />
                {marketMeta.label}
              </span>
              <span
                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${verdict.badge}`}
              >
                {translateDynamicLabel(item.verdict_label || verdict.label, lang)}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-[#F8FAFC] hover:bg-[#E8F5FE] border border-[#E2E8F0] flex items-center justify-center text-[#334155] hover:text-[#0077C8] cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto px-3.5 sm:px-4 py-3.5 space-y-3">
          {/* Hero Card */}
          <div className="ton-card rounded-2xl p-3 flex gap-3 items-center">
            <div className="w-24 h-24 rounded-2xl overflow-hidden bg-[#F4F7FB] border border-[#E2E8F0] shrink-0 relative">
              <NftImage
                src={item.photo_url}
                alt={item.collection_name}
                collectionName={item.collection_name}
                shortName={item.short_name}
                modelName={item.attributes?.find((a) => a.type === 'model')?.value}
                backdropName={item.attributes?.find((a) => a.type === 'backdrop')?.value}
                symbolName={item.attributes?.find((a) => a.type === 'symbol')?.value}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold text-[#64748B] truncate">
                {item.tg_id}
              </p>
              <h2 className="font-display text-[17px] font-extrabold text-[#0B1120] leading-tight truncate">
                {item.collection_name}{' '}
                <span className="text-[#0098EA] tabular-nums">#{item.number}</span>
              </h2>

              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] text-[10.5px] font-bold tabular-nums">
                  {t('drawer.liquidity', { score: item.liquidity_score })}
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] text-[10.5px] font-semibold tabular-nums">
                  {t('drawer.sales_24h', { count: item.sales_24h })}
                </span>
                {item.craft_tier && (
                  <span className="px-2 py-0.5 rounded-lg bg-[#0B1120] text-white text-[10px] font-extrabold">
                    {item.craft_tier}
                  </span>
                )}
                {item.locked_until && (() => {
                  const ms = new Date(item.locked_until).getTime() - Date.now();
                  if (Number.isNaN(ms) || ms <= 0) return null;
                  const days = Math.floor(ms / 86400000);
                  const hours = Math.floor((ms % 86400000) / 3600000);
                  const dayUnit = L('д', 'д', 'd');
                  const hourUnit = L('г', 'ч', 'h');
                  return (
                    <span className="px-2 py-0.5 rounded-lg bg-[#F1F5F9] border border-[#CBD5E1] text-[#334155] text-[10px] font-bold tabular-nums">
                      {t('drawer.lock', {
                        time: `${days > 0 ? `${days}${dayUnit} ` : ''}${hours}${hourUnit}`,
                      })}
                    </span>
                  );
                })()}
              </div>

              <div className="mt-2 w-full h-1.5 rounded-full bg-[#E8F5FE] overflow-hidden">
                <div
                  className={`h-full rounded-full ${getLiquidityColor(item.liquidity_score)}`}
                  style={{ width: `${Math.min(100, Math.max(8, item.liquidity_score))}%` }}
                />
              </div>
            </div>
          </div>

          {/* Owner Lookup & Direct Telegram Offer Card */}
          <div className="ton-card rounded-2xl p-3.5 space-y-2.5 border-[#BAE3FC]">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
                  <User className="w-3.5 h-3.5 text-[#0098EA]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-xs font-extrabold text-[#0B1120] truncate">
                    {t('drawer.owner_title')}
                  </h3>
                  <p className="text-[10.5px] font-semibold text-[#64748B] truncate">
                    {ownerLoading ? (
                      t('drawer.owner_checking')
                    ) : cleanOwnerUsername ? (
                      `@${cleanOwnerUsername}`
                    ) : resolvedOwnerAddress ? (
                      `TON: ${resolvedOwnerAddress.slice(0, 6)}...${resolvedOwnerAddress.slice(-4)}`
                    ) : (
                      t('drawer.owner_hidden')
                    )}
                  </p>
                </div>
              </div>

              <span
                className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border shrink-0 ${resolvedStatus.badgeClass}`}
              >
                {resolvedStatus.label}
              </span>
            </div>

            {isOffchain && (
              <div className="grid grid-cols-2 gap-2 pt-1 tabular-nums">
                <div className="rounded-xl p-2 bg-[#F8FAFC] border border-[#E2E8F0]">
                  <p className="text-[9.5px] font-bold text-[#64748B]">{t('drawer.offchain_buyout')}</p>
                  <p className="text-xs font-extrabold text-[#0077C8]">
                    ~{suggestedOffer} TON
                  </p>
                </div>
                <div className="rounded-xl p-2 bg-[#E8F5FE]/65 border border-[#BAE3FC]">
                  <p className="text-[9.5px] font-bold text-[#64748B]">{t('drawer.offchain_expected')}</p>
                  <p className="text-xs font-extrabold text-[#0B1120]">
                    ~{formatTon(item.fair_value || item.collection_floor)} TON
                  </p>
                </div>
              </div>
            )}

            {cleanOwnerUsername ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    haptic('medium');
                    openExternalLink(
                      `https://t.me/${cleanOwnerUsername}?text=${encodeURIComponent(offerText)}`,
                    );
                  }}
                  className="flex-1 ton-btn-primary h-10 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('drawer.dm_owner', { username: cleanOwnerUsername })}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyOfferTemplate}
                  title={t('drawer.copy_offer')}
                  className="h-10 px-3 rounded-xl bg-[#F4F7FB] hover:bg-[#E8F5FE] border border-[#E2E8F0] text-[#334155] hover:text-[#0077C8] text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 transition-colors"
                >
                  {offerCopied ? (
                    <Check className="w-3.5 h-3.5 text-[#0098EA]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[#0098EA]" />
                  )}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopyOfferTemplate}
                  className="h-9 px-2.5 rounded-xl bg-[#E8F5FE] hover:bg-[#D4ECFD] border border-[#BAE3FC] text-[#0077C8] text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {offerCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                      <span className="truncate">{t('drawer.copied')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                      <span className="truncate">{t('drawer.copy_offer')}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    haptic('light');
                    openExternalLink(resolvedNftUrl);
                  }}
                  className="h-9 px-2.5 rounded-xl bg-white hover:bg-[#F4F7FB] border border-[#E2E8F0] text-[#0B1120] text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.open_tg_nft')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Dedicated Visual AI ("Очі GiftKit") Card */}
          <div className="ton-card rounded-2xl p-3.5 border-[#BAE3FC] bg-gradient-to-br from-white via-white to-[#F2F9FF] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
                  <Eye className="w-4 h-4 text-[#0098EA]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-xs font-extrabold text-[#0B1120] truncate">
                    {t('drawer.vision_title')}
                  </h3>
                  {visionProvider && (
                    <p className="text-[10px] font-semibold text-[#64748B]">
                      {t('drawer.vision_source', { source: visionProvider })}
                    </p>
                  )}
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-lg text-[10.5px] font-extrabold border shrink-0 ${
                  visualScore !== null && visualScore >= 8.0
                    ? 'bg-[#0098EA] text-white border-[#0098EA]'
                    : 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]'
                }`}
              >
                {visualTag}
              </span>
            </div>

            {/* Score Bar */}
            <div className="space-y-1">
              <div className="flex items-baseline justify-between text-[11px] tabular-nums">
                <span className="font-semibold text-[#64748B]">{t('drawer.vision_index')}</span>
                <span className="font-extrabold text-[#0B1120]">
                  {visualScore !== null ? (
                    <>
                      <span className="text-[15px] text-[#0098EA]">
                        {visualScore.toFixed(1)}
                      </span>
                      <span className="text-[#64748B]"> / 10</span>
                    </>
                  ) : (
                    <span className="text-[#64748B]">{t('drawer.vision_not_rated')}</span>
                  )}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#E8F5FE] overflow-hidden border border-[#BAE3FC]/60">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#0098EA] to-[#0077C8] transition-all duration-300"
                  style={{ width: `${visualScorePct}%` }}
                />
              </div>
            </div>

            {/* Extracted Pixel Color Swatches + Harmony Label */}
            {(swatches.length > 0 || item.harmony_label || item.is_monochrome) && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {swatches.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                    {swatches.map((hex, idx) => (
                      <span
                        key={`${hex}-${idx}`}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-white border border-[#E2E8F0] text-[10px] font-bold text-[#334155] font-mono"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-[#0B1120]/15 shrink-0"
                          style={{ backgroundColor: hex }}
                        />
                        {hex.toUpperCase()}
                      </span>
                    ))}
                  </div>
                )}

                {(item.harmony_label || item.is_monochrome) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] text-[10.5px] font-extrabold">
                    <Sparkles className="w-3 h-3 text-[#0098EA]" />
                    {translateDynamicLabel(item.harmony_label || 'Монохром', lang)}
                  </span>
                )}
              </div>
            )}

            {/* 24h Trend Chip */}
            {item.trend_label && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] text-[10.5px] font-bold text-[#0077C8] tabular-nums">
                  <Flame className="w-3 h-3 text-[#0098EA]" />
                  <span>{translateDynamicLabel(item.trend_label, lang)}</span>
                  {typeof item.trend_boost_percent === 'number' &&
                    item.trend_boost_percent > 0 && (
                      <span className="font-extrabold">
                        (+{item.trend_boost_percent}%)
                      </span>
                    )}
                </span>
              </div>
            )}

            {/* AI Vision Comment */}
            {item.ai_vision_comment && (
              <div className="rounded-xl p-2.5 bg-white border border-[#E2E8F0] text-[11.5px] text-[#334155] leading-snug">
                {item.ai_vision_comment}
              </div>
            )}

            {/* Deep AI Vision Check + Visual 1:1 Twins Buttons */}
            <div className={onFindTwins ? 'grid grid-cols-2 gap-2' : ''}>
              <button
                type="button"
                disabled={visionLoading}
                onClick={handleRunVisionScore}
                className="w-full h-9 px-2.5 rounded-xl bg-[#E8F5FE] hover:bg-[#D4ECFD] border border-[#BAE3FC] text-[#0077C8] text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                {visionLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0098EA] shrink-0" />
                    <span className="truncate">{t('drawer.vision_analyzing')}</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                    <span className="truncate">AI Vision</span>
                  </>
                )}
              </button>

              {onFindTwins && (
                <button
                  type="button"
                  onClick={() => {
                    haptic('light');
                    onFindTwins(item);
                  }}
                  className="w-full h-9 px-2.5 rounded-xl bg-white hover:bg-[#E8F5FE] border border-[#BAE3FC] text-[#0B1120] hover:text-[#0077C8] text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.twins_btn')}</span>
                </button>
              )}
            </div>
          </div>

          {/* X-Ray Recommendation */}
          {recommendation && (
            <div className="rounded-2xl p-3 bg-[#E8F5FE] border border-[#BAE3FC] flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#0098EA] shrink-0 mt-0.5" />
              <p className="text-[12px] font-semibold text-[#0B1120] leading-snug">
                {recommendation}
              </p>
            </div>
          )}

          {/* 4-Metric Valuation Grid */}
          <div className="grid grid-cols-2 gap-2">
            <div className="ton-card rounded-2xl p-3">
              <p className="text-[10.5px] font-semibold text-[#64748B]">{t('drawer.price_now')}</p>
              <p className="text-[18px] font-extrabold text-[#0B1120] tabular-nums mt-0.5">
                {formatTon(item.price)}{' '}
                <span className="text-xs font-bold text-[#0098EA]">TON</span>
              </p>
              <p className="text-[10.5px] text-[#64748B] tabular-nums">
                {formatUsd(item.price, tonUsd)} · {t('drawer.fee_label', { fee: item.fee_percent })}
              </p>
            </div>

            <div className="ton-card rounded-2xl p-3">
              <p className="text-[10.5px] font-semibold text-[#64748B]">{t('drawer.collection_floor')}</p>
              <p className="text-[18px] font-extrabold text-[#0B1120] tabular-nums mt-0.5">
                {formatTon(item.collection_floor)}{' '}
                <span className="text-xs font-bold text-[#0098EA]">TON</span>
              </p>
              <p className="text-[10.5px] text-[#334155] tabular-nums">
                {t('drawer.discount')}{' '}
                <span
                  className={
                    item.discount_percent > 0
                      ? 'font-bold text-[#0077C8]'
                      : 'font-bold text-[#64748B]'
                  }
                >
                  {formatPercent(item.discount_percent, false)}
                </span>
              </p>
            </div>

            <div className="ton-card rounded-2xl p-3 border-[#BAE3FC] bg-gradient-to-br from-white to-[#F2F9FF]">
              <p className="text-[10.5px] font-semibold text-[#0077C8]">
                {t('drawer.fair_value')}
              </p>
              <p className="text-[18px] font-extrabold text-[#0098EA] tabular-nums mt-0.5">
                {formatTon(item.fair_value)}{' '}
                <span className="text-xs font-bold">TON</span>
              </p>
              <p className="text-[10.5px] text-[#64748B] tabular-nums">
                {formatUsd(item.fair_value, tonUsd)}
              </p>
            </div>

            <div
              className={`ton-card rounded-2xl p-3 ${
                item.net_profit_ton > 0
                  ? 'border-[#BAE3FC] bg-gradient-to-br from-white to-[#E8F5FE]/65'
                  : 'border-[#E2E8F0] bg-[#F8FAFC]'
              }`}
            >
              <p className="text-[10.5px] font-semibold text-[#64748B]">
                {t('drawer.net_profit')}
              </p>
              <p
                className={`text-[18px] font-extrabold tabular-nums mt-0.5 ${
                  item.net_profit_ton > 0 ? 'text-[#0077C8]' : 'text-[#334155]'
                }`}
              >
                {item.net_profit_ton > 0 ? '+' : ''}
                {formatTon(item.net_profit_ton)}{' '}
                <span className="text-xs font-bold">TON</span>
              </p>
              <p
                className={`text-[10.5px] font-bold tabular-nums ${
                  item.net_profit_percent > 0 ? 'text-[#0098EA]' : 'text-[#64748B]'
                }`}
              >
                ROI {formatPercent(item.net_profit_percent)}
              </p>
            </div>
          </div>

          {/* Model Floor Overpay Warning Badge */}
          {overpayWarningText && (
            <div className="rounded-2xl px-3 py-2.5 bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#92400E] shrink-0" />
              <p className="text-[11.5px] font-extrabold leading-snug tabular-nums">
                {overpayWarningText}
              </p>
            </div>
          )}

          {/* Rent ROI Estimate Row */}
          {typeof item.rent_daily_ton === 'number' && item.rent_daily_ton > 0 && (
            <div className="ton-card rounded-2xl px-3 py-2.5 flex items-center gap-2.5 border-[#BAE3FC] bg-white">
              <div className="w-7 h-7 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
                <CalendarClock className="w-3.5 h-3.5 text-[#0098EA]" />
              </div>
              <p className="text-[11.5px] font-bold text-[#0B1120] tabular-nums leading-snug">
                {t('drawer.rent_avg')}{' '}
                <span className="text-[#0077C8] font-extrabold">
                  {t('drawer.rent_per_day', { price: item.rent_daily_ton.toFixed(2) })}
                </span>{' '}
                <span className="text-[#64748B] font-semibold">
                  {t('drawer.rent_payback', {
                    days:
                      item.rent_payback_days ??
                      Math.max(1, Math.round(item.price / item.rent_daily_ton)),
                  })}
                </span>
              </p>
            </div>
          )}

          {/* Resale Speed Estimator Table */}
          {item.resale_estimates && item.resale_estimates.length > 0 && (
            <div className="ton-card rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold text-[#0B1120] inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#0098EA]" />
                  {t('drawer.resale_title')}
                </h3>
                <span className="text-[10px] font-bold text-[#64748B]">{t('drawer.resale_scenarios')}</span>
              </div>

              <div className="overflow-hidden rounded-xl border border-[#E2E8F0]">
                <table className="w-full text-left border-collapse tabular-nums">
                  <thead>
                    <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[10px] font-bold text-[#64748B]">
                      <th className="py-2 px-2.5">{t('drawer.resale_sell_price')}</th>
                      <th className="py-2 px-2.5">{t('drawer.resale_profit')}</th>
                      <th className="py-2 px-2.5 text-right">{t('drawer.resale_time')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] bg-white text-[11px]">
                    {item.resale_estimates.map((tier, idx) => {
                      const positive = tier.net_profit_ton >= 0;
                      return (
                        <tr key={`${tier.label}-${idx}`} className="hover:bg-[#F8FAFC]">
                          <td className="py-2 px-2.5">
                            <span className="block font-extrabold text-[#0B1120]">
                              {formatTon(tier.price)} TON
                            </span>
                            <span className="block text-[9.5px] font-semibold text-[#64748B]">
                              {translateDynamicLabel(tier.label, lang)}
                            </span>
                          </td>
                          <td className="py-2 px-2.5">
                            <span
                              className={`font-extrabold ${
                                positive ? 'text-[#0077C8]' : 'text-[#64748B]'
                              }`}
                            >
                              {positive ? '+' : ''}
                              {formatTon(tier.net_profit_ton)} TON
                            </span>
                            <span
                              className={`block text-[9.5px] font-bold ${
                                positive ? 'text-[#0098EA]' : 'text-[#64748B]'
                              }`}
                            >
                              {tier.net_profit_percent >= 0 ? '+' : ''}
                              {tier.net_profit_percent.toFixed(1)}%
                            </span>
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-[#334155]">
                            {translateDynamicLabel(tier.est_time, lang)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Interactive Flip Profit Calculator */}
          <div className="ton-card rounded-2xl p-3 bg-gradient-to-r from-white to-[#F4F8FE] border-[#BAE3FC]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11.5px] font-extrabold text-[#0B1120] inline-flex items-center gap-1.5">
                <Calculator className="w-3.5 h-3.5 text-[#0098EA]" />
                {t('drawer.calc_title')}
              </span>
              <span className="text-[10px] font-semibold text-[#64748B] tabular-nums">
                {t('drawer.calc_fee', { fee: item.fee_percent, amount: formatTon(calcFeeTon) })}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <label className="block text-[10px] font-bold text-[#64748B] mb-0.5">
                  {t('drawer.calc_target')}
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0.1"
                  value={targetSell}
                  onChange={(e) => setTargetSell(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl bg-white border border-[#BAE3FC] text-xs font-extrabold text-[#0B1120] tabular-nums focus:outline-none focus:border-[#0098EA]"
                />
              </div>
              <div className="text-right shrink-0 rounded-xl px-3 py-1.5 bg-white border border-[#E2E8F0] tabular-nums">
                <p className="text-[9.5px] font-bold text-[#64748B]">{t('drawer.calc_result')}</p>
                <p
                  className={`text-[13.5px] font-extrabold ${
                    calcNetProfit >= 0 ? 'text-[#0077C8]' : 'text-[#0B1120]'
                  }`}
                >
                  {calcNetProfit >= 0 ? '+' : ''}
                  {formatTon(calcNetProfit)} TON ({calcRoi >= 0 ? '+' : ''}
                  {calcRoi.toFixed(1)}%)
                </p>
              </div>
            </div>
          </div>

          {/* Alerts: Rare Combo / Thin Floor / Wash Trade */}
          {item.is_rare_combo && (
            <div className="rounded-2xl p-3 bg-[#E8F5FE] border border-[#BAE3FC] flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#0098EA] flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-white" />
              </div>
              <div>
                <p className="text-xs font-extrabold text-[#0B1120]">
                  {t('drawer.rare_combo')}
                </p>
                <p className="text-[11px] text-[#0077C8] font-medium">
                  {item.combo_label
                    ? translateDynamicLabel(item.combo_label, lang)
                    : t('drawer.rare_combo_desc')}
                </p>
              </div>
            </div>
          )}

          {item.thin_floor_warning && (
            <div className="rounded-2xl p-3 bg-[#F8FAFC] border border-[#CBD5E1] flex items-center gap-2.5">
              <Flame className="w-4 h-4 text-[#0098EA] shrink-0" />
              <p className="text-[11.5px] font-semibold text-[#0B1120]">
                {t('drawer.thin_floor')} {translateDynamicLabel(item.thin_floor_warning, lang)}
              </p>
            </div>
          )}

          {item.wash_trade_risk && (
            <div className="rounded-2xl p-3 bg-[#F8FAFC] border border-[#CBD5E1] flex items-center gap-2.5">
              <ShieldAlert className="w-4 h-4 text-[#0098EA] shrink-0" />
              <p className="text-[11.5px] font-semibold text-[#0B1120]">
                {t('drawer.wash_trade')}
              </p>
            </div>
          )}

          {/* Traits Breakdown */}
          <div className="ton-card rounded-2xl p-3.5">
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs font-extrabold text-[#0B1120] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#0098EA]" />
                {t('drawer.traits_title')}
              </h3>
            </div>
            <div className="space-y-2">
              {(item.attributes || []).map((attr, idx) => (
                <div
                  key={`${attr.type}-${attr.value}-${idx}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]"
                >
                  <div className="min-w-0">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                      {t(`drawer.trait_${attr.type}`) !== `drawer.trait_${attr.type}`
                        ? t(`drawer.trait_${attr.type}`)
                        : TRAIT_LABELS[attr.type] || attr.type}
                    </span>
                    <p className="text-[12.5px] font-bold text-[#0B1120] truncate">
                      {attr.value}
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <span className="inline-block px-1.5 py-0.5 rounded-md bg-[#E8F5FE] text-[#0077C8] text-[10px] font-extrabold">
                      {attr.rarity_percent.toFixed(1)}%
                    </span>
                    <p className="text-[11px] font-bold text-[#0B1120] mt-0.5">
                      {t('drawer.trait_floor', { price: formatTon(attr.trait_floor) })}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Cross-Market Comparison */}
          <div className="ton-card rounded-2xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <h3 className="text-xs font-extrabold text-[#0B1120]">
                {t('drawer.markets_compare')}
              </h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] text-[10.5px] font-bold">
                <TrendingUp className="w-3 h-3" />
                {t('drawer.best_sell', { market: bestSellMeta.label, price: formatTon(item.best_sell_price) })}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(item.market_prices || []).map((mp) => {
                const meta = getMarketMeta(mp.market);
                const isBest = mp.market === item.best_sell_market;
                const rowUrl =
                  (mp.market === item.market && item.market_url ? item.market_url : null) ||
                  mp.url ||
                  `https://t.me/nft/${item.tg_id}`;
                return (
                  <button
                    key={mp.market}
                    type="button"
                    onClick={() => {
                      haptic('light');
                      api.trackMarketClick(mp.market);
                      openExternalLink(rowUrl);
                    }}
                    className={`rounded-xl p-2.5 border text-left transition-colors cursor-pointer ${
                      isBest
                        ? 'bg-[#E8F5FE]/65 border-[#BAE3FC] hover:bg-[#D4ECFD]/60'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#BAE3FC]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${meta.text}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                        {meta.label}
                      </span>
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                          mp.is_live
                            ? 'bg-[#E8F5FE] text-[#0077C8]'
                            : 'bg-white text-[#64748B] border border-[#E2E8F0]'
                        }`}
                      >
                        {mp.is_live ? 'LIVE' : 'EST'}
                      </span>
                    </div>
                    <p className="text-[14px] font-extrabold text-[#0B1120] tabular-nums mt-1">
                      {formatTon(mp.floor_price)}{' '}
                      <span className="text-[10px] font-bold text-[#0098EA]">TON</span>
                    </p>
                    <p className="text-[10px] text-[#64748B] tabular-nums flex items-center justify-between">
                      <span>{L('Комісія', 'Комиссия', 'Fee')} {mp.fee_percent}%</span>
                      <ExternalLink className="w-2.5 h-2.5 text-[#0098EA]" />
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Recent Real Sales (Last 3-5 Sales) */}
          <div className="ton-card rounded-2xl p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h3 className="text-xs font-extrabold text-[#0B1120]">
                {t('drawer.recent_sales')}
              </h3>
              {salesList.length > 0 && (
                <span className="text-[10px] font-bold text-[#64748B] tabular-nums">
                  {t('drawer.last_sales', { count: Math.min(salesList.length, 5) })}
                </span>
              )}
            </div>
            {salesList.length === 0 ? (
              <p className="text-xs text-[#64748B] text-center py-3">
                {t('drawer.no_sales')}
              </p>
            ) : (
              <div className="space-y-1.5">
                {salesList.slice(0, 5).map((sale, idx) => {
                  const sMeta = getMarketMeta(sale.market);
                  return (
                    <div
                      key={`${sale.timestamp}-${idx}`}
                      className="flex items-center justify-between px-2.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${sMeta.bg} ${sMeta.text} ${sMeta.border}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${sMeta.dot}`} />
                          {sMeta.label}
                        </span>
                        <span className="text-[11px] text-[#64748B] truncate">
                          {sale.tx_type === 'offer_accepted'
                            ? t('drawer.offer_accepted')
                            : t('drawer.direct_sale')}
                        </span>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <span className="font-extrabold text-[#0B1120]">
                          {formatTon(sale.price)} TON
                        </span>
                        <span className="block text-[10px] text-[#64748B]">
                          {translateDynamicLabel(formatTimeAgo(sale.timestamp), lang)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Bottom Action Bar */}
        <div className="bg-white border-t border-[#E2E8F0] px-3.5 sm:px-4 py-3 shrink-0 space-y-2">
          {isOffchain ? (
            <>
              {cleanOwnerUsername ? (
                <button
                  type="button"
                  onClick={() => {
                    haptic('medium');
                    openExternalLink(
                      `https://t.me/${cleanOwnerUsername}?text=${encodeURIComponent(offerText)}`,
                    );
                  }}
                  className="w-full ton-btn-primary h-11 rounded-xl font-bold text-[12.5px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span className="truncate">{t('drawer.dm_owner', { username: cleanOwnerUsername })}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCopyOfferTemplate}
                  className="w-full ton-btn-primary h-11 rounded-xl font-bold text-[12.5px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {offerCopied ? (
                    <>
                      <Check className="w-4 h-4 shrink-0" />
                      <span>{t('drawer.offer_copied')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 shrink-0" />
                      <span>{t('drawer.copy_offer_price', { price: suggestedOffer })}</span>
                    </>
                  )}
                </button>
              )}

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    haptic('light');
                    openExternalLink(resolvedNftUrl);
                  }}
                  className="h-9 rounded-xl bg-[#F8FAFC] hover:bg-[#E8F5FE] border border-[#E2E8F0] text-[#0B1120] font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.btn_profile')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleShareGift}
                  className="h-9 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#0B1120] font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.btn_share')}</span>
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleAction('portfolio', onAddPortfolio)}
                  className="h-9 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <Briefcase className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.btn_to_portfolio')}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleAction('buy', onBuy)}
                  className="ton-btn-primary h-11 rounded-xl font-bold text-[12.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <ShoppingCart className="w-4 h-4" />
                  <span>
                    {busyAction === 'buy'
                      ? t('drawer.btn_executing')
                      : t('drawer.btn_buy', { mode: dryRun ? 'DRY' : 'LIVE' })}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleAction('offer', onMakeOffer)}
                  className="ton-btn-primary h-11 rounded-xl font-bold text-[12.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Zap className="w-4 h-4" />
                  <span>{busyAction === 'offer' ? t('drawer.btn_sending') : t('drawer.btn_make_offer')}</span>
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    haptic('light');
                    openExternalLink(`https://t.me/nft/${item.tg_id}`);
                  }}
                  className="h-9 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] font-bold text-[10.5px] flex items-center justify-center gap-1 cursor-pointer px-1"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.btn_profile')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    haptic('light');
                    api.trackMarketClick(item.market);
                    openExternalLink(item.market_url || `https://t.me/nft/${item.tg_id}`);
                  }}
                  className="h-9 rounded-xl bg-[#F8FAFC] hover:bg-[#E8F5FE] border border-[#E2E8F0] text-[#0B1120] font-bold text-[10.5px] flex items-center justify-center gap-1 cursor-pointer px-1"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.btn_market')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleShareGift}
                  className="h-9 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#0B1120] font-bold text-[10.5px] flex items-center justify-center gap-1 cursor-pointer px-1"
                >
                  <Share2 className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.btn_share')}</span>
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleAction('portfolio', onAddPortfolio)}
                  className="h-9 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] font-bold text-[10.5px] flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60 px-1"
                >
                  <Briefcase className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />
                  <span className="truncate">{t('drawer.btn_portfolio')}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
