import React from 'react';
import { Flame, Layers, Sparkles } from 'lucide-react';
import type { CollectionCraftsResponse } from '../types/api';
import { formatTon, haptic } from '../utils/format';
import { useI18n } from '../i18n';

interface CollectionCraftPanelProps {
  data: CollectionCraftsResponse | null;
  loading: boolean;
  onInspectModel: (shortName: string, modelName: string) => void;
}

export const CollectionCraftPanel: React.FC<CollectionCraftPanelProps> = ({
  data,
  loading,
  onInspectModel,
}) => {
  const { lang } = useI18n();
  const L = (ua: string, ru: string, en: string) => (lang === 'en' ? en : lang === 'ru' ? ru : ua);
  const numLocale = lang === 'en' ? 'en-US' : lang === 'ru' ? 'ru-RU' : 'uk-UA';
  const pcsLabel = L('шт', 'шт', 'pcs');

  if (loading && !data) {
    return <div className="ton-card rounded-2xl p-6 h-56 animate-pulse bg-white" />;
  }
  if (!data) return null;

  const s = data.summary;
  const maxDayBurned = Math.max(1, ...(data.by_day || []).map((d) => d.burned + d.crafted));
  const hasDailyCraftLog = s.all.burned > 0 || (data.by_day && data.by_day.length > 0);

  const tierBadgeClass = (tier: string) => {
    const t = tier.toUpperCase();
    if (t === 'LEGENDARY') return 'bg-[#0098EA] text-white';
    if (t === 'EPIC') return 'bg-[#E8F5FE] text-[#0077C8] border border-[#BAE3FC]';
    if (t === 'RARE') return 'bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1]';
    return 'bg-[#F8FAFC] text-[#64748B] border border-[#E2E8F0]';
  };

  return (
    <div className="space-y-3">
      {/* Craft Overview & KPI Summary */}
      <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-[14px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#0098EA]" />
              {L('Крафти та рідкісні моделі', 'Крафты и редкие модели', 'Crafts & Rare Models')} · {data.collection_name}
            </h3>
            <p className="text-[11px] font-medium text-[#64748B] mt-0.5">
              {L(
                'Крафтові та ультра-рідкісні моделі з мінімальним тиражем у колекції (дані Portals Live)',
                'Крафтовые и ультра-редкие модели с минимальным тиражом в коллекции (данные Portals Live)',
                'Crafted and ultra-rare models with the lowest supply in the collection (Portals Live)',
              )}
            </p>
          </div>
          {data.history_since && (
            <span className="text-[10px] font-semibold text-[#64748B]">
              {L('Історія з', 'История с', 'History since')} {data.history_since}
            </span>
          )}
        </div>

        {/* 3 Clean KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums">
          <div className="rounded-xl p-3 bg-[#E8F5FE]/65 border border-[#BAE3FC]">
            <p className="font-display text-[18px] font-extrabold text-[#0077C8]">
              {data.tiers.legendary.toLocaleString(numLocale)} {pcsLabel}
            </p>
            <p className="text-[10.5px] font-bold text-[#334155]">
              LEGENDARY ({L('до 5 шт на модель', 'до 5 шт на модель', 'up to 5 pcs per model')})
            </p>
          </div>
          <div className="rounded-xl p-3 bg-[#F8FAFC] border border-[#E2E8F0]">
            <p className="font-display text-[18px] font-extrabold text-[#0098EA]">
              {data.tiers.epic.toLocaleString(numLocale)} {pcsLabel}
            </p>
            <p className="text-[10.5px] font-semibold text-[#64748B]">
              EPIC ({L('до 25 шт на модель', 'до 25 шт на модель', 'up to 25 pcs per model')})
            </p>
          </div>
          <div className="rounded-xl p-3 bg-[#F8FAFC] border border-[#E2E8F0]">
            <p className="font-display text-[18px] font-extrabold text-[#0B1120]">
              {data.tiers.rare.toLocaleString(numLocale)} {pcsLabel}
            </p>
            <p className="text-[10.5px] font-semibold text-[#64748B]">
              RARE ({L('до 80 шт на модель', 'до 80 шт на модель', 'up to 80 pcs per model')})
            </p>
          </div>
        </div>

        {/* Bordered Craft Burn/Success Table (shown when burn/craft logs exist) */}
        {hasDailyCraftLog && (
          <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
            <table className="w-full text-xs tabular-nums border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] divide-x divide-[#E2E8F0] text-[#64748B] text-[10.5px]">
                  <th className="text-left py-2.5 px-3 font-bold">{L('Показник', 'Показатель', 'Metric')}</th>
                  <th className="text-right py-2.5 px-3 font-bold">{L('Доба', 'Сутки', '24h')}</th>
                  <th className="text-right py-2.5 px-3 font-bold">{L('7 днів', '7 дней', '7d')}</th>
                  <th className="text-right py-2.5 px-3 font-bold">{L('30 днів', '30 дней', '30d')}</th>
                  <th className="text-right py-2.5 px-3 font-bold">{L('Всього', 'Всего', 'Total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                <tr className="divide-x divide-[#E2E8F0] bg-white">
                  <td className="py-2.5 px-3 font-bold text-[#0B1120]">{L('Успішні крафти', 'Успешные крафты', 'Successful Crafts')}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-[#0098EA]">{s.day.success}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-[#0098EA]">{s.week.success}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-[#0098EA]">{s.month.success}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-[#0B1120]">{s.all.success}</td>
                </tr>
                <tr className="divide-x divide-[#E2E8F0] bg-[#FAFCFF]">
                  <td className="py-2.5 px-3 font-bold text-[#334155]">{L('Невдалі спроби', 'Неудачные попытки', 'Failed Attempts')}</td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#64748B]">
                    {s.day.failed !== null ? `≈ ${s.day.failed}` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#64748B]">
                    {s.week.failed !== null ? `≈ ${s.week.failed}` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#64748B]">—</td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#64748B]">—</td>
                </tr>
                <tr className="divide-x divide-[#E2E8F0] bg-white">
                  <td className="py-2.5 px-3 font-bold text-[#0B1120]">{L('Згоріло подарунків', 'Сгорело подарков', 'Burned Gifts')}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-[#0B1120]">{s.day.burned}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-[#0B1120]">{s.week.burned}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-[#0B1120]">{s.month.burned}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold text-[#0077C8]">{s.all.burned}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Daily Craft History (Last 14 Days) */}
      {data.by_day.length > 0 && (
        <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-2.5">
          <h3 className="font-display text-[13.5px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-[#0098EA]" />
            {L(
              `Динаміка крафтів та спалення (останні ${data.by_day.length} днів)`,
              `Динамика крафтов и сжигания (последние ${data.by_day.length} дней)`,
              `Craft & Burn Dynamics (last ${data.by_day.length} days)`,
            )}
          </h3>
          <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5 tabular-nums">
            {[...data.by_day].reverse().map((row) => {
              const craftPct = Math.max(4, (row.crafted / maxDayBurned) * 100);
              const burnPct = Math.max(4, (row.burned / maxDayBurned) * 100);
              return (
                <div
                  key={row.day}
                  className="px-2.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3 text-xs"
                >
                  <span className="font-bold text-[#334155] w-20 shrink-0">{row.day.slice(5)}</span>
                  <div className="flex-1 h-2.5 rounded-full bg-[#E2E8F0] overflow-hidden flex">
                    <div style={{ width: `${craftPct}%` }} className="bg-[#0098EA] h-full" />
                    <div style={{ width: `${burnPct}%` }} className="bg-[#94A3B8] h-full" />
                  </div>
                  <span className="text-[10.5px] font-extrabold text-[#0077C8] shrink-0">
                    {L(
                      `+${row.crafted} крафт / -${row.burned} спал.`,
                      `+${row.crafted} крафт / -${row.burned} сожж.`,
                      `+${row.crafted} craft / -${row.burned} burn`,
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Crafted / Rare Models Bordered Table with Clear Column Dividers */}
      <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-[13.5px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-[#0098EA]" />
            {L(
              `Крафтові та рідкісні моделі (${data.crafted_models.length})`,
              `Крафтовые и редкие модели (${data.crafted_models.length})`,
              `Crafted & Rare Models (${data.crafted_models.length})`,
            )}
          </h3>
          <span className="text-[10.5px] font-semibold text-[#64748B]">
            {L('Натисніть на рядок для X-Ray', 'Нажмите на строку для X-Ray', 'Click a row for X-Ray')}
          </span>
        </div>

        {data.crafted_models.length === 0 ? (
          <p className="text-xs text-[#64748B] text-center py-6">
            {L(
              'Для цієї колекції рідкісні моделі ще завантажуються.',
              'Для этой коллекции редкие модели ещё загружаются.',
              'Rare models for this collection are still loading.',
            )}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
            <table className="w-full text-xs tabular-nums border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] divide-x divide-[#E2E8F0] text-[#64748B] text-[10.5px]">
                  <th className="text-left py-2.5 px-3 font-bold">{L('Модель', 'Модель', 'Model')}</th>
                  <th className="text-center py-2.5 px-3 font-bold w-24">{L('Рідкість', 'Редкость', 'Rarity')}</th>
                  <th className="text-right py-2.5 px-3 font-bold w-24">{L('Живих', 'Живых', 'Alive')}</th>
                  <th className="text-right py-2.5 px-3 font-bold w-36">{L('Флор / Продаж', 'Флор / Продажа', 'Floor / Sale')}</th>
                  <th className="text-right py-2.5 px-3 font-bold w-36">{L('Остання продажа', 'Последняя продажа', 'Last Sale')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {data.crafted_models.map((m, idx) => (
                  <tr
                    key={m.name}
                    onClick={() => {
                      haptic('light');
                      onInspectModel(data.short_name, m.name);
                    }}
                    className={`divide-x divide-[#E2E8F0] hover:bg-[#E8F5FE]/60 cursor-pointer transition-colors ${
                      idx % 2 === 1 ? 'bg-[#FAFCFF]' : 'bg-white'
                    }`}
                  >
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={m.photo_url}
                          alt={m.name}
                          loading="lazy"
                          className="w-9 h-9 rounded-lg object-contain bg-white border border-[#E2E8F0] p-0.5 shrink-0"
                        />
                        <span className="font-extrabold text-[#0B1120] truncate">
                          {m.name}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md text-[9.5px] font-extrabold ${tierBadgeClass(
                          m.tier,
                        )}`}
                      >
                        {m.tier}
                      </span>
                      <span className="block text-[10px] font-semibold text-[#64748B] mt-0.5">
                        {m.rarity_percent > 0 ? `${m.rarity_percent}%` : '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-extrabold text-[#0B1120]">
                      {m.alive.toLocaleString(numLocale)} {pcsLabel}
                    </td>
                    <td className="py-2.5 px-3 text-right font-extrabold text-[#0098EA]">
                      {m.min_price ? (
                        <>
                          <span>
                            {L(
                              `від ${formatTon(m.min_price, 1)} TON`,
                              `от ${formatTon(m.min_price, 1)} TON`,
                              `from ${formatTon(m.min_price, 1)} TON`,
                            )}
                          </span>
                          {m.on_sale_count > 0 && (
                            <span className="block text-[10px] font-semibold text-[#64748B]">
                              {L(
                                `${m.on_sale_count} на маркеті`,
                                `${m.on_sale_count} на маркете`,
                                `${m.on_sale_count} listed`,
                              )}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-[#94A3B8] font-semibold">
                          {L('немає в продажі', 'нет в продаже', 'not listed')}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-[#334155]">
                      {m.last_sale_price ? (
                        <span>
                          {formatTon(m.last_sale_price, 1)} TON
                          <span className="block text-[10px] text-[#64748B]">{m.last_sale_ago}</span>
                        </span>
                      ) : (
                        <span className="text-[#94A3B8]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
