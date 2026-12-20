import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { ScannerTraitsResponse } from '../types/api';
import { formatTon, haptic } from '../utils/format';
import { useI18n } from '../i18n';

export interface ScannerFilterState {
  onSaleOnly: boolean;
  showLocked: boolean;
  selectedMarkets: string[];
  offchainCategories: string[];
  minPrice: string;
  maxPrice: string;
  niceNumberOnly: boolean;
  monochromeOnly: boolean;
  craftedOnly: boolean;
  selectedModels: string[];
  selectedBackdrops: string[];
  selectedSymbols: string[];
}

interface ScannerFilterSidebarProps {
  open: boolean;
  onClose: () => void;
  listingMode: 'onchain' | 'offchain';
  filters: ScannerFilterState;
  onChangeFilters: (next: ScannerFilterState) => void;
  onResetFilters: () => void;
  traits: ScannerTraitsResponse | null;
  traitsLoading: boolean;
  resultsCount: number;
  hasCollectionSelected: boolean;
}

const MARKET_OPTIONS = [
  { key: 'portals', label: 'Portals' },
  { key: 'mrkt', label: 'MRKT' },
  { key: 'tonnel', label: 'Tonnel' },
  { key: 'getgems', label: 'Getgems' },
  { key: 'fragment', label: 'Fragment' },
];

const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <button
    type="button"
    onClick={() => {
      haptic('light');
      onChange(!checked);
    }}
    className="w-full flex items-center justify-between gap-2 py-2 text-left cursor-pointer"
  >
    <span className="text-[12.5px] font-bold text-[#0B1120]">{label}</span>
    <span
      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 ${
        checked ? 'bg-[#0098EA]' : 'bg-[#CBD5E1]'
      }`}
    >
      <span
        className={`block w-4.5 h-4.5 rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-4.5' : 'translate-x-0'
        }`}
      />
    </span>
  </button>
);

export const ScannerFilterSidebar: React.FC<ScannerFilterSidebarProps> = ({
  open,
  onClose,
  listingMode,
  filters,
  onChangeFilters,
  onResetFilters,
  traits,
  traitsLoading,
  resultsCount,
  hasCollectionSelected,
}) => {
  const { t } = useI18n();
  const [marketsOpen, setMarketsOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(true);
  const [backdropsOpen, setBackdropsOpen] = useState(false);
  const [symbolsOpen, setSymbolsOpen] = useState(false);

  const [modelSearch, setModelSearch] = useState('');
  const [modelSort, setModelSort] = useState<'rarity' | 'price'>('rarity');
  const [backdropSearch, setBackdropSearch] = useState('');
  const [symbolSearch, setSymbolSearch] = useState('');

  const filteredModels = useMemo(() => {
    const list = [...(traits?.models || [])];
    const q = modelSearch.trim().toLowerCase();
    const matched = q ? list.filter((m) => m.name.toLowerCase().includes(q)) : list;
    matched.sort((a, b) =>
      modelSort === 'price'
        ? (b.floor_price || 0) - (a.floor_price || 0)
        : a.rarity_percent - b.rarity_percent,
    );
    return matched;
  }, [traits, modelSearch, modelSort]);

  const filteredBackdrops = useMemo(() => {
    const list = [...(traits?.backdrops || [])];
    const q = backdropSearch.trim().toLowerCase();
    return q ? list.filter((b) => b.name.toLowerCase().includes(q)) : list;
  }, [traits, backdropSearch]);

  const filteredSymbols = useMemo(() => {
    const list = [...(traits?.symbols || [])];
    const q = symbolSearch.trim().toLowerCase();
    return q ? list.filter((s) => s.name.toLowerCase().includes(q)) : list;
  }, [traits, symbolSearch]);

  const toggleItem = (arr: string[], val: string): string[] =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  const toggleMarket = (key: string) => {
    haptic('light');
    const exists = filters.selectedMarkets.includes(key);
    const next = exists
      ? filters.selectedMarkets.filter((m) => m !== key)
      : [...filters.selectedMarkets, key];
    onChangeFilters({
      ...filters,
      selectedMarkets: next.length > 0 ? next : MARKET_OPTIONS.map((m) => m.key),
    });
  };

  const activeCount =
    (filters.selectedMarkets.length < MARKET_OPTIONS.length ? 1 : 0) +
    (listingMode === 'offchain' ? filters.offchainCategories.length : 0) +
    (filters.minPrice ? 1 : 0) +
    (filters.maxPrice ? 1 : 0) +
    (filters.niceNumberOnly ? 1 : 0) +
    (filters.monochromeOnly ? 1 : 0) +
    (filters.craftedOnly ? 1 : 0) +
    (!filters.showLocked ? 1 : 0) +
    filters.selectedModels.length +
    filters.selectedBackdrops.length +
    filters.selectedSymbols.length;

  const content = (
    <div className="flex flex-col h-full bg-white">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-[#0098EA]" />
          <h3 className="font-display text-[15px] font-extrabold text-[#0B1120]">{t('filter.title')}</h3>
          {activeCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC] text-[10px] font-extrabold tabular-nums">
              {activeCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {activeCount > 0 && (
            <button
              type="button"
              onClick={() => {
                haptic('light');
                onResetFilters();
              }}
              className="px-2 py-1 rounded-lg bg-[#F4F7FB] hover:bg-[#E8F5FE] text-[10.5px] font-bold text-[#0077C8] cursor-pointer"
            >
              {t('filter.reset')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              haptic('light');
              onClose();
            }}
            aria-label={t('filter.close')}
            className="w-7 h-7 rounded-lg bg-[#F8FAFC] hover:bg-[#E8F5FE] border border-[#E2E8F0] flex items-center justify-center text-[#334155] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {/* Dedicated Off-chain Category Multi-Select Block */}
        {listingMode === 'offchain' && (
          <div className="rounded-xl border border-[#BAE3FC] bg-[#F8FAFC] p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-extrabold text-[#0B1120]">
                {t('filter.offchain_category')}
              </span>
              {filters.offchainCategories.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-md bg-[#0098EA] text-white text-[10px] font-extrabold tabular-nums">
                  {filters.offchainCategories.length}
                </span>
              )}
            </div>
            <div className="space-y-1.5">
              {(
                [
                  ['profiles', t('filter.offchain_profiles')],
                  ['wallets', t('filter.offchain_wallets')],
                ] as const
              ).map(([catKey, catLabel]) => {
                const selected = filters.offchainCategories.includes(catKey);
                return (
                  <button
                    key={catKey}
                    type="button"
                    onClick={() => {
                      haptic('light');
                      onChangeFilters({
                        ...filters,
                        offchainCategories: toggleItem(filters.offchainCategories, catKey),
                      });
                    }}
                    className={`w-full px-3 py-2 rounded-xl text-[11.5px] font-bold border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#E8F5FE] border-[#0098EA] text-[#0077C8]'
                        : 'bg-white border-[#E2E8F0] text-[#334155] hover:border-[#BAE3FC]'
                    }`}
                  >
                    <span className="truncate">{catLabel}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-[#0098EA] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Core Toggles */}
        <div className="divide-y divide-[#F1F5F9]">
          <ToggleRow
            label={t('filter.on_sale_only')}
            checked={filters.onSaleOnly}
            onChange={(v) => onChangeFilters({ ...filters, onSaleOnly: v })}
          />
          <ToggleRow
            label={t('filter.show_locked')}
            checked={filters.showLocked}
            onChange={(v) => onChangeFilters({ ...filters, showLocked: v })}
          />
        </div>

        {/* Markets Dropdown (5/5) */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] overflow-hidden">
          <button
            type="button"
            onClick={() => {
              haptic('light');
              setMarketsOpen((p) => !p);
            }}
            className="w-full h-10 px-3 flex items-center justify-between text-xs font-bold text-[#0B1120] cursor-pointer"
          >
            <span>
              {t('filter.markets')}{' '}
              <span className="text-[#0098EA] font-extrabold tabular-nums">
                {filters.selectedMarkets.length}/{MARKET_OPTIONS.length}
              </span>
            </span>
            {marketsOpen ? (
              <ChevronUp className="w-4 h-4 text-[#64748B]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#64748B]" />
            )}
          </button>
          {marketsOpen && (
            <div className="px-2.5 pb-2.5 grid grid-cols-2 gap-1.5 border-t border-[#E2E8F0] pt-2">
              {MARKET_OPTIONS.map((m) => {
                const active = filters.selectedMarkets.includes(m.key);
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => toggleMarket(m.key)}
                    className={`h-8 px-2.5 rounded-lg text-[11px] font-bold border flex items-center justify-between cursor-pointer ${
                      active
                        ? 'bg-[#E8F5FE] border-[#0098EA] text-[#0077C8]'
                        : 'bg-white border-[#E2E8F0] text-[#334155]'
                    }`}
                  >
                    <span>{m.label}</span>
                    {active && <Check className="w-3 h-3 text-[#0098EA]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Price From - To TON */}
        <div className="flex items-center gap-2">
          <input
            type="number"
            min="0"
            step="0.5"
            value={filters.minPrice}
            onChange={(e) => onChangeFilters({ ...filters, minPrice: e.target.value })}
            placeholder={t('filter.price_from')}
            className="w-full h-9 px-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-xs font-semibold text-[#0B1120] tabular-nums focus:outline-none focus:border-[#0098EA] focus:bg-white"
          />
          <span className="text-[#94A3B8] text-xs">—</span>
          <input
            type="number"
            min="0"
            step="0.5"
            value={filters.maxPrice}
            onChange={(e) => onChangeFilters({ ...filters, maxPrice: e.target.value })}
            placeholder={t('filter.price_to')}
            className="w-full h-9 px-2.5 rounded-xl bg-[#F4F7FB] border border-[#E2E8F0] text-xs font-semibold text-[#0B1120] tabular-nums focus:outline-none focus:border-[#0098EA] focus:bg-white"
          />
        </div>

        {/* Special Visual / Trait Switches */}
        <div className="divide-y divide-[#F1F5F9] border-t border-b border-[#E2E8F0]">
          <ToggleRow
            label={t('filter.nice_numbers')}
            checked={filters.niceNumberOnly}
            onChange={(v) => onChangeFilters({ ...filters, niceNumberOnly: v })}
          />
          <ToggleRow
            label={t('filter.monochrome_only')}
            checked={filters.monochromeOnly}
            onChange={(v) => onChangeFilters({ ...filters, monochromeOnly: v })}
          />
          <ToggleRow
            label={t('filter.crafted_only')}
            checked={filters.craftedOnly}
            onChange={(v) => onChangeFilters({ ...filters, craftedOnly: v })}
          />
        </div>

        {/* MODEL ACCORDION */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              haptic('light');
              setModelsOpen((p) => !p);
            }}
            className="w-full flex items-center justify-between text-xs font-extrabold text-[#0B1120] cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <span>{t('filter.model')}</span>
              {hasCollectionSelected && traits?.models && (
                <span className="text-[10px] font-semibold text-[#64748B] tabular-nums">
                  ({traits.models.length})
                </span>
              )}
              {filters.selectedModels.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-md bg-[#0098EA] text-white text-[10px]">
                  {filters.selectedModels.length}
                </span>
              )}
            </span>
            {modelsOpen ? (
              <ChevronUp className="w-4 h-4 text-[#64748B]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#64748B]" />
            )}
          </button>

          {modelsOpen && (
            <div className="space-y-2">
              {!hasCollectionSelected ? (
                <p className="text-[11px] text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-2.5">
                  {t('filter.model_select_col')}
                </p>
              ) : (
                <>
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder={t('filter.model_search')}
                        className="w-full h-8 pl-7 pr-2 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0] text-[11px] font-semibold text-[#0B1120] focus:outline-none focus:border-[#0098EA]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setModelSort('rarity')}
                      className={`h-8 px-2 rounded-lg text-[10.5px] font-extrabold border cursor-pointer ${
                        modelSort === 'rarity'
                          ? 'bg-[#E8F5FE] border-[#0098EA] text-[#0077C8]'
                          : 'bg-white border-[#E2E8F0] text-[#64748B]'
                      }`}
                    >
                      %
                    </button>
                    <button
                      type="button"
                      onClick={() => setModelSort('price')}
                      className={`h-8 px-2 rounded-lg text-[10.5px] font-extrabold border cursor-pointer ${
                        modelSort === 'price'
                          ? 'bg-[#E8F5FE] border-[#0098EA] text-[#0077C8]'
                          : 'bg-white border-[#E2E8F0] text-[#64748B]'
                      }`}
                    >
                      TON
                    </button>
                  </div>

                  <div className="max-h-60 overflow-y-auto space-y-1 pr-0.5">
                    {traitsLoading ? (
                      <div className="space-y-1.5">
                        {[1, 2, 3, 4].map((i) => (
                          <div key={i} className="h-9 rounded-lg bg-[#F4F7FB] animate-pulse" />
                        ))}
                      </div>
                    ) : (
                      filteredModels.map((m) => {
                        const selected = filters.selectedModels.includes(m.name);
                        return (
                          <button
                            key={m.name}
                            type="button"
                            onClick={() => {
                              haptic('light');
                              onChangeFilters({
                                ...filters,
                                selectedModels: toggleItem(filters.selectedModels, m.name),
                              });
                            }}
                            className={`w-full px-2 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#E8F5FE] border-[#0098EA]'
                                : 'bg-[#F8FAFC] border-transparent hover:border-[#BAE3FC]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={m.photo_url}
                                alt={m.name}
                                loading="lazy"
                                className="w-7 h-7 rounded-lg object-contain bg-white border border-[#E2E8F0] p-0.5 shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-[11.5px] font-bold text-[#0B1120] truncate">
                                  {m.name}
                                </p>
                                <div className="flex items-center gap-1">
                                  {m.tier && (
                                    <span className="px-1 py-0.2 rounded bg-[#E8F5FE] text-[#0077C8] text-[8.5px] font-extrabold">
                                      {m.tier}
                                    </span>
                                  )}
                                  <span className="text-[9.5px] text-[#64748B] tabular-nums">
                                    {m.rarity_percent}%
                                  </span>
                                </div>
                              </div>
                            </div>
                            <div className="text-right shrink-0 tabular-nums">
                              <p className="text-[11px] font-extrabold text-[#0077C8]">
                                {m.floor_price > 0 ? `${formatTon(m.floor_price, 1)}` : '—'}
                              </p>
                              <p className="text-[9.5px] text-[#64748B]">{t('filter.pcs', { count: m.count })}</p>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* BACKDROP ACCORDION */}
        <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => {
              haptic('light');
              setBackdropsOpen((p) => !p);
            }}
            className="w-full flex items-center justify-between text-xs font-extrabold text-[#0B1120] cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <span>{t('filter.backdrop')}</span>
              {traits?.backdrops && (
                <span className="text-[10px] font-semibold text-[#64748B] tabular-nums">
                  ({traits.backdrops.length})
                </span>
              )}
              {filters.selectedBackdrops.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-md bg-[#0098EA] text-white text-[10px]">
                  {filters.selectedBackdrops.length}
                </span>
              )}
            </span>
            {backdropsOpen ? (
              <ChevronUp className="w-4 h-4 text-[#64748B]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#64748B]" />
            )}
          </button>

          {backdropsOpen && (
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={backdropSearch}
                  onChange={(e) => setBackdropSearch(e.target.value)}
                  placeholder={t('filter.backdrop_search')}
                  className="w-full h-8 pl-7 pr-2 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0] text-[11px] font-semibold text-[#0B1120] focus:outline-none focus:border-[#0098EA]"
                />
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1 pr-0.5">
                {filteredBackdrops.map((b) => {
                  const selected = filters.selectedBackdrops.includes(b.name);
                  return (
                    <button
                      key={b.name}
                      type="button"
                      onClick={() => {
                        haptic('light');
                        onChangeFilters({
                          ...filters,
                          selectedBackdrops: toggleItem(filters.selectedBackdrops, b.name),
                        });
                      }}
                      className={`w-full px-2 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#E8F5FE] border-[#0098EA]'
                          : 'bg-[#F8FAFC] border-transparent hover:border-[#BAE3FC]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-5 h-5 rounded-full border border-[#0B1120]/15 shrink-0"
                          style={{
                            background: `radial-gradient(circle, ${b.center_hex} 0%, ${b.edge_hex} 100%)`,
                          }}
                        />
                        <span className="text-[11.5px] font-bold text-[#0B1120] truncate">
                          {b.name}
                        </span>
                      </div>
                      <span className="text-[10.5px] font-bold text-[#0077C8] tabular-nums shrink-0">
                        {b.floor_price > 0 ? `${formatTon(b.floor_price, 1)} TON` : `${b.rarity_percent}%`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* SYMBOL (PATTERN) ACCORDION */}
        <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => {
              haptic('light');
              setSymbolsOpen((p) => !p);
            }}
            className="w-full flex items-center justify-between text-xs font-extrabold text-[#0B1120] cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <span>{t('filter.symbol')}</span>
              {filters.selectedSymbols.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-md bg-[#0098EA] text-white text-[10px]">
                  {filters.selectedSymbols.length}
                </span>
              )}
            </span>
            {symbolsOpen ? (
              <ChevronUp className="w-4 h-4 text-[#64748B]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#64748B]" />
            )}
          </button>

          {symbolsOpen && (
            <div className="space-y-2">
              {!hasCollectionSelected ? (
                <p className="text-[11px] text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-2.5">
                  {t('filter.symbol_select_col')}
                </p>
              ) : (
                <>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={symbolSearch}
                      onChange={(e) => setSymbolSearch(e.target.value)}
                      placeholder={t('filter.symbol_search')}
                      className="w-full h-8 pl-7 pr-2 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0] text-[11px] font-semibold text-[#0B1120] focus:outline-none focus:border-[#0098EA]"
                    />
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-1 pr-0.5">
                    {filteredSymbols.map((s) => {
                      const selected = filters.selectedSymbols.includes(s.name);
                      return (
                        <button
                          key={s.name}
                          type="button"
                          onClick={() => {
                            haptic('light');
                            onChangeFilters({
                              ...filters,
                              selectedSymbols: toggleItem(filters.selectedSymbols, s.name),
                            });
                          }}
                          className={`w-full px-2 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#E8F5FE] border-[#0098EA]'
                              : 'bg-[#F8FAFC] border-transparent hover:border-[#BAE3FC]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-5 h-5 rounded-md bg-[#E8F5FE] border border-[#BAE3FC] flex items-center justify-center shrink-0"
                            >
                              <span
                                className="w-3.5 h-3.5 block bg-[#0077C8]"
                                style={{
                                  WebkitMaskImage: `url("${s.pattern_url}")`,
                                  maskImage: `url("${s.pattern_url}")`,
                                  WebkitMaskSize: 'contain',
                                  maskSize: 'contain',
                                  WebkitMaskRepeat: 'no-repeat',
                                  maskRepeat: 'no-repeat',
                                  WebkitMaskPosition: 'center',
                                  maskPosition: 'center',
                                }}
                              />
                            </span>
                            <span className="text-[11.5px] font-bold text-[#0B1120] truncate">
                              {s.name}
                            </span>
                          </div>
                          <span className="text-[10.5px] font-bold text-[#0077C8] tabular-nums shrink-0">
                            {s.floor_price > 0 ? `${formatTon(s.floor_price, 1)} TON` : `${s.rarity_percent}%`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Sticky Bottom CTA */}
      <div className="p-3 border-t border-[#E2E8F0] lg:hidden shrink-0">
        <button
          type="button"
          onClick={() => {
            haptic('light');
            onClose();
          }}
          className="w-full h-11 rounded-2xl ton-btn-primary text-white text-xs font-extrabold cursor-pointer tabular-nums"
        >
          {t('filter.show_lots', { count: resultsCount })}
        </button>
      </div>
    </div>
  );

  if (!open) return null;

  return (
    <>
      {/* Desktop Collapsible Left Sidebar */}
      <aside className="hidden lg:block w-[288px] shrink-0 sticky top-[70px] max-h-[calc(100vh-88px)] ton-card rounded-2xl overflow-hidden">
        {content}
      </aside>

      {/* Mobile / Tablet Slide-Over Drawer */}
      <div className="fixed inset-0 z-50 lg:hidden flex">
        <div
          className="absolute inset-0 bg-[#0B1120]/45 backdrop-blur-[2px]"
          onClick={onClose}
        />
        <div className="relative z-10 w-[86vw] max-w-[330px] h-full shadow-2xl border-r border-[#E2E8F0] overflow-hidden">
          {content}
        </div>
      </div>
    </>
  );
};
