import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  Globe,
  KeyRound,
  Pencil,
  Save,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  api,
  loadPersistedUserPrefs,
  savePersistedUserPrefs,
  saveStoredUserProfile,
} from '../api/client';
import type { AppSettings, OverviewResponse, UserProfile } from '../types/api';
import { formatTon, getMarketMeta, haptic, openExternalLink } from '../utils/format';
import { useI18n, type Lang } from '../i18n';

interface MarketsPageProps {
  overview: OverviewResponse | null;
  userProfile: UserProfile | null;
  onUserSynced: (user: UserProfile) => void;
  onSettingsSaved: () => Promise<void>;
  onNotify: (title: string, message?: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

const DEFAULT_SETTINGS: AppSettings = {
  dry_run: true,
  daily_limit_ton: 150,
  daily_spent_ton: 0,
  max_single_buy_ton: 50,
  stop_loss_percent: 15,
  wallet_address: '',
  wallet_balance_ton: 0,
  tg_bot_token: '',
  tg_admin_chat_id: '',
  webapp_url: '',
  getgems_api_key: '',
  portals_init_data: '',
  mrkt_init_data: '',
  tonnel_init_data: '',
  giftsniper_api_key: '',
  mistake_sniper_enabled: true,
  mistake_ton_ranges: '1-100,100-250,250-500,500-1000,1000+',
  gemini_api_key: '',
  openai_api_key: '',
};

const MISTAKE_TON_BANDS = [
  { key: '1-100', label: '1–100 TON' },
  { key: '100-250', label: '100–250 TON' },
  { key: '250-500', label: '250–500 TON' },
  { key: '500-1000', label: '500–1000 TON' },
  { key: '1000+', label: '1000+ TON' },
];

function getMarketDefinitions(L: (ua: string, ru: string, en: string) => string) {
  return [
    {
      key: 'portals',
      name: 'Portals',
      field: 'portals_init_data' as const,
      fieldLabel: L(
        'Portals initData (опц. для автопокупки)',
        'Portals initData (опц. для автопокупки)',
        'Portals initData (optional for auto-buy)',
      ),
      fee: '5%',
      desc: L(
        'Підключено автоматично без ключів (прямий парсинг усіх 124 колекцій, флорів, атрибутів та прямі переходи на лот)',
        'Подключено автоматически без ключей (прямой парсинг всех 124 коллекций, флоров, атрибутов и прямые переходы на лот)',
        'Connected automatically without keys (direct parsing of all 124 collections, floors, traits & direct listing links)',
      ),
      guide: L(
        'Публічні флори, атрибути та прямі переходи на лот у @portals працюють автоматично без ключів. Для приватного автобая: відкрийте @portals у Telegram Web -> F12 -> скопіюйте tgWebAppData.',
        'Публичные флоры, атрибуты и прямые переходы на лот в @portals работают автоматически без ключей. Для приватного автобая: откройте @portals в Telegram Web -> F12 -> скопируйте tgWebAppData.',
        'Public floors, traits & direct listing links on @portals work automatically without keys. For private auto-buy: open @portals in Telegram Web -> F12 -> copy tgWebAppData.',
      ),
    },
    {
      key: 'getgems',
      name: 'Getgems',
      field: 'getgems_api_key' as const,
      fieldLabel: 'Getgems API Key (GraphQL)',
      fee: '5%',
      desc: L(
        'Публічні флори та статистика працюють автоматично без ключів',
        'Публичные флоры и статистика работают автоматически без ключей',
        'Public floors and stats work automatically without keys',
      ),
      guide: L(
        'Публічні ончейн-флори та переходи на лоти Getgems працюють автоматично без ключів. Опціональний GraphQL ключ підвищує ліміт запитів.',
        'Публичные ончейн-флоры и переходы на лоты Getgems работают автоматически без ключей. Опциональный GraphQL ключ повышает лимит запросов.',
        'Public on-chain floors and Getgems listing links work automatically without keys. Optional GraphQL key increases rate limits.',
      ),
    },
    {
      key: 'mrkt',
      name: 'MRKT',
      field: 'mrkt_init_data' as const,
      fieldLabel: L(
        'MRKT Telegram initData (автооновлюється через MTProto)',
        'MRKT Telegram initData (автообновляется через MTProto)',
        'MRKT Telegram initData (auto-refreshed via MTProto)',
      ),
      fee: '4%',
      desc: L(
        'Живі лоти, флори 135 колекцій та прямі переходи у @mrkt',
        'Живые лоты, флоры 135 коллекций и прямые переходы в @mrkt',
        'Live listings, floors for 135 collections & direct links in @mrkt',
      ),
      guide: L(
        'Оновлюється автоматично через Telethon MTProto (TG_API_ID + TG_API_HASH) кожні 30 хв або вручну через поле нижче.',
        'Обновляется автоматически через Telethon MTProto (TG_API_ID + TG_API_HASH) каждые 30 мин или вручную через поле ниже.',
        'Auto-refreshed via Telethon MTProto (TG_API_ID + TG_API_HASH) every 30 min, or enter manually below.',
      ),
    },
    {
      key: 'tonnel',
      name: 'Tonnel',
      field: 'tonnel_init_data' as const,
      fieldLabel: L(
        'Tonnel Network initData (автооновлюється через MTProto)',
        'Tonnel Network initData (автообновляется через MTProto)',
        'Tonnel Network initData (auto-refreshed via MTProto)',
      ),
      fee: '2.5%',
      desc: L(
        'Живі лоти, флори та прямі переходи у @tonnel_network_bot',
        'Живые лоты, флоры и прямые переходы в @tonnel_network_bot',
        'Live listings, floors & direct links in @tonnel_network_bot',
      ),
      guide: L(
        'Оновлюється автоматично через Telethon MTProto (TG_API_ID + TG_API_HASH) кожні 30 хв після 1-разового входу сесії або вручну нижче.',
        'Обновляется автоматически через Telethon MTProto (TG_API_ID + TG_API_HASH) каждые 30 мин после одноразового входа сессии или вручную ниже.',
        'Auto-refreshed via Telethon MTProto (TG_API_ID + TG_API_HASH) every 30 min after one-time session login, or manually below.',
      ),
    },
    {
      key: 'fragment',
      name: 'Fragment & Telegram NFT',
      field: null,
      fieldLabel: '',
      fee: '5%',
      desc: L(
        'Підключено автоматично без ключів (прямий парсинг колекцій, номерів та прямі переходи t.me/nft/...)',
        'Подключено автоматически без ключей (прямой парсинг коллекций, номеров и прямые переходы t.me/nft/...)',
        'Connected automatically without keys (direct parsing of collections, numbers & t.me/nft/... links)',
      ),
      guide: '',
    },
  ];
}

function resizeImageToDataUrl(
  file: File,
  maxSize = 256,
  L: (ua: string, ru: string, en: string) => string = (ua) => ua,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error(L('Не вдалося прочитати файл', 'Не удалось прочитать файл', 'Failed to read file')));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () =>
        reject(new Error(L('Некоректне зображення', 'Некорректное изображение', 'Invalid image')));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error(L('Canvas недоступний', 'Canvas недоступен', 'Canvas unavailable')));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const MarketsPage: React.FC<MarketsPageProps> = ({
  overview,
  userProfile,
  onUserSynced,
  onSettingsSaved,
  onNotify,
}) => {
  const { lang, setLang, t } = useI18n();
  const L = (ua: string, ru: string, en: string) => (lang === 'en' ? en : lang === 'ru' ? ru : ua);
  const marketDefinitions = getMarketDefinitions(L);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingTg, setTestingTg] = useState(false);
  const [expandedMarket, setExpandedMarket] = useState<string | null>(null);
  const [mistakeMenuOpen, setMistakeMenuOpen] = useState<boolean>(false);
  const [avatarErr, setAvatarErr] = useState(false);
  const [refInfo, setRefInfo] = useState<{
    ref_link: string;
    invited_count: number;
    instant_refresh_active: boolean;
    remaining_seconds: number;
  } | null>(null);
  const [refCopied, setRefCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .getMyReferrals()
      .then((res) => {
        if (alive && res) setRefInfo(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userProfile?.tg_user_id]);

  const activeMistakeRanges = (settings.mistake_ton_ranges || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const toggleMistakeRange = (bandKey: string) => {
    haptic('light');
    const exists = activeMistakeRanges.includes(bandKey);
    const next = exists
      ? activeMistakeRanges.filter((k) => k !== bandKey)
      : [...activeMistakeRanges, bandKey];
    setSettings({ ...settings, mistake_ton_ranges: next.join(',') });
  };

  // Slide-Up "Мій профіль" Bottom Sheet State
  const [showProfileSheet, setShowProfileSheet] = useState(false);
  const [editName, setEditName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editPhoto, setEditPhoto] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openProfileSheet = () => {
    haptic('light');
    const currentName =
      [userProfile?.first_name, userProfile?.last_name].filter(Boolean).join(' ') || 'Denis';
    const currentUsername = userProfile?.username || 'absolutikdenchik';
    setEditName(currentName);
    setEditUsername(currentUsername.replace(/^@/, ''));
    setEditPhoto(userProfile?.photo_url || '');
    setShowProfileSheet(true);
  };

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file, 256, L);
      setEditPhoto(dataUrl);
      setAvatarErr(false);
    } catch (err) {
      onNotify(
        L('Не вдалося обробити фото', 'Не удалось обработать фото', 'Failed to process photo'),
        err instanceof Error
          ? err.message
          : L('Спробуйте інше зображення', 'Попробуйте другое изображение', 'Try another image'),
        'error',
      );
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    haptic('medium');
    const cleanName = editName.trim() || 'Denis';
    const cleanUser = editUsername.trim().replace(/^@/, '') || 'absolutikdenchik';
    setSavingProfile(true);
    try {
      const res = await api.updateProfile({
        first_name: cleanName,
        username: cleanUser,
        photo_url: editPhoto,
      });
      const updatedUser: UserProfile = res?.user || {
        tg_user_id: userProfile?.tg_user_id || 'owner',
        first_name: cleanName,
        username: cleanUser,
        photo_url: editPhoto,
      };
      saveStoredUserProfile(updatedUser);
      onUserSynced(updatedUser);
      setShowProfileSheet(false);
      onNotify(
        L('Профіль збережено', 'Профиль сохранён', 'Profile saved'),
        `${cleanName} (@${cleanUser})`,
        'success',
      );
    } catch {
      const fallbackUser: UserProfile = {
        tg_user_id: userProfile?.tg_user_id || 'owner',
        first_name: cleanName,
        username: cleanUser,
        photo_url: editPhoto,
      };
      saveStoredUserProfile(fallbackUser);
      onUserSynced(fallbackUser);
      setShowProfileSheet(false);
      onNotify(
        L('Профіль збережено', 'Профиль сохранён', 'Profile saved'),
        `${cleanName} (@${cleanUser})`,
        'success',
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const [data, savedPrefs] = await Promise.all([
        api.getSettings().catch(() => ({}) as Partial<AppSettings>),
        loadPersistedUserPrefs().catch(() => null),
      ]);
      const merged: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...data,
        ...(savedPrefs || {}),
      };
      setSettings(merged);
      // Silently re-hydrate backend if Vercel cold-started with defaults
      if (savedPrefs && Object.keys(savedPrefs).length > 0) {
        api.updateSettings(savedPrefs).catch(() => {});
      }
    } catch {
      // keep defaults if offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleSave = async () => {
    haptic('medium');
    setSaving(true);
    try {
      savePersistedUserPrefs(settings);
      const updated = await api.updateSettings(settings);
      const next = { ...DEFAULT_SETTINGS, ...updated };
      setSettings(next);
      savePersistedUserPrefs(next);
      await onSettingsSaved();
      onNotify(
        L('Налаштування збережено', 'Настройки сохранены', 'Settings saved'),
        settings.dry_run
          ? L('Активний безпечний DRY-RUN режим', 'Активен безопасный DRY-RUN режим', 'Safe DRY-RUN mode is active')
          : L('Увага: LIVE-режим торгівлі активовано!', 'Внимание: LIVE-режим торговли активирован!', 'Warning: LIVE trading mode activated!'),
        'success',
      );
    } catch (err) {
      onNotify(
        L('Помилка збереження', 'Ошибка сохранения', 'Failed to save'),
        err instanceof Error ? err.message : '',
        'error',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestTelegram = async () => {
    haptic('light');
    setTestingTg(true);
    try {
      const res = await api.testTelegram();
      onNotify(
        res.ok
          ? L('Telegram Бот на зв’язку!', 'Telegram Бот на связи!', 'Telegram Bot is online!')
          : L('Telegram Бот не налаштований', 'Telegram Бот не настроен', 'Telegram Bot not configured'),
        res.message ||
          res.detail ||
          (res.ok
            ? L('Тестове повідомлення доставлено', 'Тестовое сообщение доставлено', 'Test message delivered')
            : L('Перевірте токен і Chat ID', 'Проверьте токен и Chat ID', 'Check your token and Chat ID')),
        res.ok ? 'success' : 'warning',
      );
    } catch (err) {
      onNotify(
        L('Помилка перевірки ТГ', 'Ошибка проверки ТГ', 'Telegram check failed'),
        err instanceof Error ? err.message : '',
        'error',
      );
    } finally {
      setTestingTg(false);
    }
  };

  const connectDemoWallet = () => {
    haptic('success');
    setSettings((prev) => ({
      ...prev,
      wallet_address: 'UQD9x7mK2pL8vN4qR6wT3yB5cF1hJ0sA8eG7uP2zX9kM4nW',
      wallet_balance_ton: prev.wallet_balance_ton || 248.6,
    }));
    onNotify(
      L('Демо-гаманець підключено', 'Демо-кошелёк подключён', 'Demo wallet connected'),
      L('Натисніть «Зберегти налаштування» нижче', 'Нажмите «Сохранить настройки» ниже', 'Click "Save settings" below'),
      'info',
    );
  };

  const disconnectWallet = () => {
    haptic('light');
    setSettings((prev) => ({
      ...prev,
      wallet_address: '',
      wallet_balance_ton: 0,
    }));
  };

  const getMarketStatusBadge = (marketKey: string) => {
    const fromSettings = settings.markets_status?.find(
      (m) => m.market.toLowerCase() === marketKey,
    );
    const liveList = overview?.live_markets || ['portals', 'getgems'];
    const isLive =
      fromSettings?.is_live ??
      (fromSettings?.status === 'LIVE' || liveList.includes(marketKey));

    if (isLive) {
      return {
        label: 'LIVE',
        cls: 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]',
      };
    }
    const keyField = marketDefinitions.find((m) => m.key === marketKey)?.field;
    const hasKey = Boolean(keyField && settings[keyField]);
    if (hasKey) {
      return {
        label: 'API OK',
        cls: 'bg-[#E8F5FE] text-[#0098EA] border-[#BAE3FC]',
      };
    }
    return {
      label: 'EST',
      cls: 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]',
    };
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pb-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="ton-card rounded-2xl p-5 h-44 animate-pulse" />
        ))}
      </div>
    );
  }

  const isConnected = Boolean(settings.wallet_address?.trim());
  const hasVisionKey = Boolean(
    settings.gemini_api_key?.trim() || settings.openai_api_key?.trim(),
  );
  const displayFullName =
    [userProfile?.first_name, userProfile?.last_name].filter(Boolean).join(' ') ||
    'Denis';
  const rawUsername = (userProfile?.username || 'absolutikdenchik').replace(/^@/, '');
  const displayUsername = `@${rawUsername}`;
  const initials = (displayFullName || rawUsername || 'GK').slice(0, 2).toUpperCase();

  return (
    <div className="space-y-4 pb-6">
      {/* Minimalist "Мій профіль" Block + Language Switcher */}
      <div className="space-y-2">
        <h2 className="font-display text-[14px] font-extrabold text-[#0B1120] px-1">
          {t('markets.profile_title')}
        </h2>
        <section className="ton-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              {userProfile?.photo_url && !avatarErr ? (
                <img
                  src={userProfile.photo_url}
                  alt={displayFullName}
                  onError={() => setAvatarErr(true)}
                  className="w-14 h-14 rounded-full object-cover border border-[#E2E8F0] shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-[#0098EA] text-white font-display font-extrabold text-lg flex items-center justify-center border border-[#E2E8F0] shrink-0">
                  {initials}
                </div>
              )}

              <div className="min-w-0">
                <p className="text-[17px] font-extrabold text-[#0B1120] leading-tight truncate">
                  {displayFullName}
                </p>
                <p className="text-[13.5px] font-semibold text-[#0B1120] mt-0.5 truncate">
                  {displayUsername}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={openProfileSheet}
              title={t('markets.edit_profile')}
              className="w-10 h-10 rounded-xl bg-[#F4F7FB] hover:bg-[#E8F5FE] border border-[#E2E8F0] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <Pencil className="w-4 h-4 text-[#0B1120]" />
            </button>
          </div>

          {/* Sleek Oval Full-Width 3-Way Language Switcher (Ua | Ru | En) */}
          <div className="w-full rounded-full p-1 bg-white border border-[#BAE3FC] grid grid-cols-3 gap-1.5">
            {(
              [
                ['ua', 'Ua'],
                ['ru', 'Ru'],
                ['en', 'En'],
              ] as [Lang, string][]
            ).map(([code, label]) => {
              const selected = lang === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => {
                    haptic('light');
                    setLang(code);
                  }}
                  className={
                    selected
                      ? 'rounded-full bg-[#0098EA] text-white font-extrabold text-xs h-8 transition-colors cursor-pointer'
                      : 'rounded-full bg-white text-[#0098EA] border border-[#0098EA] font-extrabold text-xs h-8 hover:bg-[#E8F5FE] transition-colors cursor-pointer'
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Slide-Up Bottom Sheet ("Мій профіль") */}
      {showProfileSheet && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0B1120]/45 backdrop-blur-[2px] animate-fade-in">
          <div className="absolute inset-0" onClick={() => setShowProfileSheet(false)} />
          <form
            onSubmit={handleSaveProfile}
            className="relative z-10 w-full sm:max-w-[420px] bg-white rounded-t-[28px] sm:rounded-3xl p-5 space-y-4 animate-sheet-up shadow-2xl border border-[#E2E8F0]"
          >
            {/* Header */}
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[16px] font-extrabold text-[#0B1120]">
                {t('markets.profile_title')}
              </h3>
              <button
                type="button"
                onClick={() => setShowProfileSheet(false)}
                className="w-8 h-8 rounded-full bg-[#F8FAFC] hover:bg-[#E8F5FE] border border-[#E2E8F0] flex items-center justify-center text-[#0B1120] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Centered Circular Avatar Picker */}
            <div className="text-center space-y-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handlePickPhoto}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-24 h-24 rounded-full overflow-hidden border-2 border-[#BAE3FC] mx-auto relative group cursor-pointer flex items-center justify-center bg-[#F4F7FB]"
              >
                {editPhoto ? (
                  <img
                    src={editPhoto}
                    alt={editName || 'Avatar'}
                    className="w-full h-full object-cover rounded-full"
                  />
                ) : (
                  <span className="w-full h-full bg-[#0098EA] text-white font-display font-extrabold text-2xl flex items-center justify-center">
                    {(editName || editUsername || 'GK').slice(0, 2).toUpperCase()}
                  </span>
                )}
                <span className="absolute inset-0 bg-[#0B1120]/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Camera className="w-6 h-6 text-white" />
                </span>
              </button>
              <p
                onClick={() => fileInputRef.current?.click()}
                className="text-[11.5px] font-semibold text-[#0098EA] cursor-pointer"
              >
                {t('markets.change_photo')}
              </p>
            </div>

            {/* Row 1: Name */}
            <div>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder={t('markets.name_placeholder')}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-[14px] font-bold text-[#0B1120] placeholder:text-[#64748B] focus:outline-none focus:border-[#0098EA]"
              />
            </div>

            {/* Row 2: Username */}
            <div>
              <input
                type="text"
                value={editUsername}
                onChange={(e) => setEditUsername(e.target.value)}
                placeholder={t('markets.username_placeholder')}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-[14px] font-semibold text-[#0B1120] placeholder:text-[#64748B] focus:outline-none focus:border-[#0098EA]"
              />
            </div>

            {/* Bottom Oval Save Button */}
            <button
              type="submit"
              disabled={savingProfile}
              className="w-full h-11 rounded-full ton-btn-primary text-white text-sm font-extrabold cursor-pointer disabled:opacity-60"
            >
              {savingProfile ? t('markets.saving') : t('markets.save')}
            </button>
          </form>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Left Column: Wallet + Markets Status */}
        <div className="space-y-4">
          {/* TON Connect Wallet Card */}
          <section className="ton-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl ton-btn-primary flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4 text-white" />
                </div>
                <div>
                  <h2 className="font-display text-[14px] font-extrabold text-[#0B1120]">
                    {t('markets.wallet_title')}
                  </h2>
                  <p className="text-[10.5px] text-[#64748B]">
                    {t('markets.wallet_subtitle')}
                  </p>
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border ${
                  isConnected
                    ? 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]'
                    : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]'
                }`}
              >
                {isConnected ? t('markets.connected') : t('markets.not_connected')}
              </span>
            </div>

            <div className="space-y-2 text-xs">
              <input
                type="text"
                value={settings.wallet_address}
                onChange={(e) => setSettings({ ...settings, wallet_address: e.target.value })}
                placeholder={t('markets.wallet_placeholder')}
                className="w-full h-10 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-mono text-[11.5px] text-[#0B1120] focus:outline-none focus:border-[#0098EA]"
              />

              {isConnected ? (
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC]">
                  <div className="tabular-nums">
                    <span className="text-[10.5px] text-[#0077C8] font-semibold">
                      {t('markets.available_balance')}
                    </span>
                    <p className="text-sm font-extrabold text-[#0B1120]">
                      {formatTon(settings.wallet_balance_ton ?? 248.6)} TON
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={disconnectWallet}
                    className="px-3 py-1.5 rounded-xl bg-white text-[#DC2626] border border-[#FECACA] text-[11px] font-bold cursor-pointer"
                  >
                    {t('markets.disconnect')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={connectDemoWallet}
                  className="w-full h-9 rounded-xl bg-[#E8F5FE] hover:bg-[#D4ECFD] text-[#0077C8] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors border border-[#BAE3FC]"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>{t('markets.connect_demo')}</span>
                </button>
              )}
            </div>
          </section>

          {/* Markets Status & API Keys */}
          <section className="ton-card rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[14px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-[#0098EA]" />
                {t('markets.status_title')}
              </h2>
              <span className="text-[10.5px] font-semibold text-[#64748B]">
                {t('markets.tap_for_keys')}
              </span>
            </div>

            <div className="space-y-2">
              {marketDefinitions.map((m) => {
                const meta = getMarketMeta(m.key);
                const badge = getMarketStatusBadge(m.key);
                const isOpen = expandedMarket === m.key;

                return (
                  <div
                    key={m.key}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => m.field && setExpandedMarket(isOpen ? null : m.key)}
                      className="w-full p-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${meta.dot}`} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-extrabold text-[#0B1120]">{m.name}</span>
                            <span className="text-[10px] text-[#64748B] font-semibold">
                              {t('markets.fee')} {m.fee}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-[#64748B] truncate">{m.desc}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        {m.field &&
                          (isOpen ? (
                            <ChevronUp className="w-4 h-4 text-[#64748B]" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[#64748B]" />
                          ))}
                      </div>
                    </button>

                    {isOpen && m.field && (
                      <div className="px-2.5 pb-2.5 pt-1.5 border-t border-[#E2E8F0] bg-white space-y-1.5">
                        {m.guide && (
                          <p className="text-[10.5px] text-[#334155] bg-[#E8F5FE] border border-[#BAE3FC] rounded-lg px-2.5 py-1.5 leading-snug">
                            {m.guide}
                          </p>
                        )}
                        <label className="text-[10.5px] font-bold text-[#334155] flex items-center gap-1">
                          <KeyRound className="w-3 h-3 text-[#0098EA]" />
                          {m.fieldLabel}
                        </label>
                        <input
                          type="password"
                          value={settings[m.field]}
                          onChange={(e) =>
                            setSettings({ ...settings, [m.field]: e.target.value })
                          }
                          placeholder={L('Вставте ключ або tgWebAppData...', 'Вставьте ключ или tgWebAppData...', 'Paste key or tgWebAppData...')}
                          className="w-full h-9 px-2.5 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0] text-xs font-mono focus:outline-none focus:border-[#0098EA]"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* Right Column: Mistake Sniper + AI Vision + Telegram Bot + Risk Management */}
        <div className="space-y-4">
          {/* Collapsible Fat-Finger / Ultra-Low Mistake Sniper Ranges Block (Zero Emojis) */}
          <section className="ton-card rounded-2xl p-4 space-y-2.5 border-[#BAE3FC]">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  haptic('light');
                  setMistakeMenuOpen((prev) => !prev);
                }}
                className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
              >
                <div className="w-8 h-8 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-4 h-4 text-[#0098EA]" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-[14px] font-extrabold text-[#0B1120] truncate">
                    {t('markets.mistake_title')}
                  </h2>
                  <p className="text-[10.5px] text-[#64748B] truncate">
                    {settings.mistake_sniper_enabled !== false
                      ? t('markets.mistake_active', {
                          active: activeMistakeRanges.length,
                          total: MISTAKE_TON_BANDS.length,
                        })
                      : t('markets.disabled')}
                  </p>
                </div>
                {mistakeMenuOpen ? (
                  <ChevronUp className="w-4 h-4 text-[#64748B] shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[#64748B] shrink-0" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  haptic('light');
                  setSettings({
                    ...settings,
                    mistake_sniper_enabled: settings.mistake_sniper_enabled === false,
                  });
                }}
                className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                  settings.mistake_sniper_enabled !== false ? 'bg-[#0098EA]' : 'bg-[#CBD5E1]'
                }`}
                aria-label={L('Увімкнути ловець помилок', 'Включить ловец ошибок', 'Toggle Mistake Sniper')}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                    settings.mistake_sniper_enabled !== false ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {mistakeMenuOpen && (
              <div className="pt-2 border-t border-[#E2E8F0] space-y-2.5">
                <p className="text-[11px] font-medium text-[#334155] leading-snug">
                  {t('markets.mistake_desc')}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {MISTAKE_TON_BANDS.map((band) => {
                    const selected = activeMistakeRanges.includes(band.key);
                    return (
                      <button
                        key={band.key}
                        type="button"
                        onClick={() => toggleMistakeRange(band.key)}
                        className={`h-9 px-2.5 rounded-xl text-[11.5px] font-extrabold border transition-colors cursor-pointer tabular-nums ${
                          selected
                            ? 'bg-[#0098EA] text-white border-[#0098EA]'
                            : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0] hover:border-[#BAE3FC]'
                        }`}
                      >
                        {band.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* AI Vision (Оцінка естетики) Card */}
          <section className="ton-card rounded-2xl p-4 space-y-2.5 border-[#BAE3FC]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-[14px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
                <Eye className="w-4 h-4 text-[#0098EA]" />
                {t('markets.vision_title')}
              </h2>
              <span
                className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border ${
                  hasVisionKey
                    ? 'bg-[#0098EA] text-white border-[#0098EA]'
                    : 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]'
                }`}
              >
                {hasVisionKey ? 'LLM + CV' : t('markets.vision_basic')}
              </span>
            </div>

            <div className="rounded-xl p-2.5 bg-[#E8F5FE] border border-[#BAE3FC] flex items-start gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[#0098EA] shrink-0 mt-0.5" />
              <p className="text-[11px] font-medium text-[#0B1120] leading-snug">
                {t('markets.vision_desc')}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block font-bold text-[#334155] mb-1">GEMINI_API_KEY</label>
                <input
                  type="password"
                  value={settings.gemini_api_key || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, gemini_api_key: e.target.value })
                  }
                  placeholder={L('AIzaSy... (опціонально)', 'AIzaSy... (опционально)', 'AIzaSy... (optional)')}
                  className="w-full h-9 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-mono text-[11.5px] focus:outline-none focus:border-[#0098EA]"
                />
              </div>
              <div>
                <label className="block font-bold text-[#334155] mb-1">OPENAI_API_KEY</label>
                <input
                  type="password"
                  value={settings.openai_api_key || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, openai_api_key: e.target.value })
                  }
                  placeholder={L('sk-... (опціонально)', 'sk-... (опционально)', 'sk-... (optional)')}
                  className="w-full h-9 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-mono text-[11.5px] focus:outline-none focus:border-[#0098EA]"
                />
              </div>
            </div>
          </section>

          {/* Telegram Bot Configuration */}
          <section className="ton-card rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[14px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
                <Bot className="w-4 h-4 text-[#0098EA]" />
                {t('markets.tg_bot_title')}
              </h2>
              <span
                className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border ${
                  overview?.bot_connected || settings.bot_connected
                    ? 'bg-[#E8F5FE] text-[#0077C8] border-[#BAE3FC]'
                    : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]'
                }`}
              >
                {overview?.bot_connected || settings.bot_connected ? t('markets.tg_active') : t('markets.tg_waiting')}
              </span>
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="block font-bold text-[#334155] mb-1">TG_BOT_TOKEN</label>
                <input
                  type="password"
                  value={settings.tg_bot_token}
                  onChange={(e) => setSettings({ ...settings, tg_bot_token: e.target.value })}
                  placeholder="123456:ABC-DEF..."
                  className="w-full h-9 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-mono text-[11.5px] focus:outline-none focus:border-[#0098EA]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-[#334155] mb-1">TG_ADMIN_CHAT_ID</label>
                  <input
                    type="text"
                    value={settings.tg_admin_chat_id}
                    onChange={(e) =>
                      setSettings({ ...settings, tg_admin_chat_id: e.target.value })
                    }
                    placeholder={L('Ваш Telegram ID', 'Ваш Telegram ID', 'Your Telegram ID')}
                    className="w-full h-9 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-mono text-[11.5px] focus:outline-none focus:border-[#0098EA]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#334155] mb-1">WEBAPP_URL</label>
                  <input
                    type="text"
                    value={settings.webapp_url}
                    onChange={(e) => setSettings({ ...settings, webapp_url: e.target.value })}
                    placeholder="https://..."
                    className="w-full h-9 px-3 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-[11.5px] focus:outline-none focus:border-[#0098EA]"
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={testingTg}
                onClick={handleTestTelegram}
                className="w-full h-9 rounded-xl bg-[#E8F5FE] hover:bg-[#D4ECFD] border border-[#BAE3FC] text-[#0077C8] font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testingTg ? t('markets.tg_testing') : t('markets.tg_test')}</span>
              </button>
            </div>
          </section>

          {/* Risk Management */}
          <section className="ton-card rounded-2xl p-4 space-y-3">
            <h2 className="font-display text-[14px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
              {settings.dry_run ? (
                <ShieldCheck className="w-4 h-4 text-[#0098EA]" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-[#0077C8]" />
              )}
              {t('markets.risk_title')}
            </h2>

            {/* Prominent DRY RUN Toggle */}
            <div
              className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                settings.dry_run
                  ? 'bg-[#E8F5FE] border-[#BAE3FC]'
                  : 'bg-[#F8FAFC] border-[#CBD5E1]'
              }`}
            >
              <div>
                <p className="text-xs font-extrabold text-[#0B1120]">
                  {t('markets.dry_run_title')}
                </p>
                <p className="text-[10.5px] text-[#334155] mt-0.5">
                  {settings.dry_run
                    ? t('markets.dry_run_on')
                    : t('markets.dry_run_off')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  haptic('medium');
                  setSettings((prev) => ({ ...prev, dry_run: !prev.dry_run }));
                }}
                className={`w-12 h-6.5 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                  settings.dry_run ? 'bg-[#0098EA]' : 'bg-[#64748B]'
                }`}
              >
                <span
                  className={`block w-5.5 h-5.5 rounded-full bg-white shadow-sm transition-transform ${
                    settings.dry_run ? 'translate-x-5.5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Numeric Guardrails */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="block text-[10.5px] font-bold text-[#334155] mb-1">
                  {t('markets.daily_limit')}
                </label>
                <input
                  type="number"
                  value={settings.daily_limit_ton}
                  onChange={(e) =>
                    setSettings({ ...settings, daily_limit_ton: Number(e.target.value) })
                  }
                  className="w-full h-9 px-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-extrabold tabular-nums focus:outline-none focus:border-[#0098EA]"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-bold text-[#334155] mb-1">
                  {t('markets.max_buy')}
                </label>
                <input
                  type="number"
                  value={settings.max_single_buy_ton}
                  onChange={(e) =>
                    setSettings({ ...settings, max_single_buy_ton: Number(e.target.value) })
                  }
                  className="w-full h-9 px-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-extrabold tabular-nums focus:outline-none focus:border-[#0098EA]"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-bold text-[#334155] mb-1">
                  {t('markets.stop_loss')}
                </label>
                <input
                  type="number"
                  value={settings.stop_loss_percent}
                  onChange={(e) =>
                    setSettings({ ...settings, stop_loss_percent: Number(e.target.value) })
                  }
                  className="w-full h-9 px-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] font-extrabold tabular-nums focus:outline-none focus:border-[#0098EA]"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="w-full ton-btn-primary h-11 rounded-xl font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? t('markets.saving') : t('markets.save_settings')}</span>
            </button>
          </section>
        </div>
      </div>

      {/* Redesigned Personal Referral Block (Bottom of Profile / Settings) */}
      <section className="ton-card rounded-2xl p-4 space-y-2.5 border-[#BAE3FC]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0">
            <Users className="w-4 h-4 text-[#0098EA]" />
          </div>
          <h3 className="font-display text-[13px] font-extrabold text-[#0B1120] truncate">
            {t('markets.ref_title')}
          </h3>
        </div>

        <div className="w-full py-2 px-3 rounded-xl bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-between text-xs font-extrabold text-[#0077C8] tabular-nums">
          <span>{t('markets.ref_invited_label')}</span>
          <span className="flex items-center gap-2">
            <span>{refInfo?.invited_count ?? 0}</span>
            {refInfo?.instant_refresh_active && refInfo.remaining_seconds > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-[#0098EA] text-white text-[10px] font-extrabold">
                +{t('markets.ref_boost_active', { hours: Math.max(1, Math.ceil(refInfo.remaining_seconds / 3600)) })}
              </span>
            )}
          </span>
        </div>

        <div className="p-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] flex items-center justify-between gap-2 text-xs">
          <code className="text-[11.5px] font-bold text-[#0B1120] truncate">
            {refInfo?.ref_link ||
              (userProfile?.tg_user_id
                ? `https://t.me/GiftKit_app?start=ref_${userProfile.tg_user_id}`
                : 'https://t.me/GiftKit_app')}
          </code>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={async () => {
              haptic('light');
              const link =
                refInfo?.ref_link ||
                (userProfile?.tg_user_id
                  ? `https://t.me/GiftKit_app?start=ref_${userProfile.tg_user_id}`
                  : 'https://t.me/GiftKit_app');
              try {
                await navigator.clipboard.writeText(link);
                setRefCopied(true);
                onNotify(t('markets.ref_copied'), link, 'success');
                window.setTimeout(() => setRefCopied(false), 2400);
              } catch {
                onNotify(L('Помилка копіювання', 'Ошибка копирования', 'Copy failed'), link, 'warning');
              }
            }}
            className="h-10 rounded-xl ton-btn-primary text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {refCopied ? <Check className="w-4 h-4 text-white" /> : <Copy className="w-4 h-4 text-white" />}
            <span>{refCopied ? t('markets.ref_copied') : t('markets.ref_copy')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              haptic('medium');
              const link =
                refInfo?.ref_link ||
                (userProfile?.tg_user_id
                  ? `https://t.me/GiftKit_app?start=ref_${userProfile.tg_user_id}`
                  : 'https://t.me/GiftKit_app');
              const shareTxt = t('markets.ref_share_text');
              openExternalLink(
                `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(shareTxt)}`,
              );
            }}
            className="h-10 rounded-xl ton-btn-primary text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-4 h-4 text-white" />
            <span>{t('markets.ref_share')}</span>
          </button>
        </div>
      </section>
    </div>
  );
};
