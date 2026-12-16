import React from 'react';
import { Flame, Layers, Sparkles } from 'lucide-react';
import type { CollectionCraftsResponse } from '../types/api';
import { formatTon, haptic } from '../utils/format';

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
  if (loading && !data) {
    return <div className="ton-card rounded-2xl p-6 h-56 animate-pulse bg-white" />;
  }
  if (!data) return null;

  const s = data.summary;
  const maxDayBurned = Math.max(1, ...(data.by_day || []).map((d) => d.burned + d.crafted));

  return (
    <div className="space-y-3">
      {/* Craft Statistics Table */}
      <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-[14px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#0098EA]" />
            Статистика крафтів · {data.collection_name}
          </h3>
          {data.history_since && (
            <span className="text-[10px] font-semibold text-[#64748B]">
              Історія з {data.history_since}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[#64748B] text-[10.5px]">
                <th className="text-left py-2 font-bold">Показник</th>
                <th className="text-right py-2 font-bold">Доба</th>
                <th className="text-right py-2 font-bold">7 днів</th>
                <th className="text-right py-2 font-bold">30 днів</th>
                <th className="text-right py-2 font-bold">Всього</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              <tr>
                <td className="py-2 font-bold text-[#0B1120]">Успішні</td>
                <td className="py-2 text-right font-extrabold text-[#0098EA]">{s.day.success}</td>
                <td className="py-2 text-right font-extrabold text-[#0098EA]">{s.week.success}</td>
                <td className="py-2 text-right font-extrabold text-[#0098EA]">{s.month.success}</td>
                <td className="py-2 text-right font-extrabold text-[#0B1120]">{s.all.success}</td>
              </tr>
              <tr>
                <td className="py-2 font-bold text-[#334155]">Невдалі</td>
                <td className="py-2 text-right font-bold text-[#64748B]">
                  {s.day.failed !== null ? `≈ ${s.day.failed}` : '—'}
                </td>
                <td className="py-2 text-right font-bold text-[#64748B]">
                  {s.week.failed !== null ? `≈ ${s.week.failed}` : '—'}
                </td>
                <td className="py-2 text-right font-bold text-[#64748B]">—</td>
                <td className="py-2 text-right font-bold text-[#64748B]">—</td>
              </tr>
              <tr>
                <td className="py-2 font-bold text-[#0B1120]">Згоріло подарунків</td>
                <td className="py-2 text-right font-extrabold text-[#0B1120]">{s.day.burned}</td>
                <td className="py-2 text-right font-extrabold text-[#0B1120]">{s.week.burned}</td>
                <td className="py-2 text-right font-extrabold text-[#0B1120]">{s.month.burned}</td>
                <td className="py-2 text-right font-extrabold text-[#0077C8]">{s.all.burned}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* 3 Craft KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums">
          <div className="rounded-xl p-3 bg-[#F8FAFC] border border-[#E2E8F0]">
            <p className="font-display text-[18px] font-extrabold text-[#0098EA]">
              {data.success_rate_percent > 0 ? `≈ ${data.success_rate_percent}%` : '—'}
            </p>
            <p className="text-[10.5px] font-semibold text-[#64748B]">
              крафтів закінчуються успіхом
            </p>
          </div>
          <div className="rounded-xl p-3 bg-[#F8FAFC] border border-[#E2E8F0]">
            <p className="font-display text-[18px] font-extrabold text-[#0B1120]">
              {data.single_gift_chance_percent > 0 ? `${data.single_gift_chance_percent}%` : '—'}
            </p>
            <p className="text-[10.5px] font-semibold text-[#64748B]">
              шанс одного подарунка в крафті
            </p>
          </div>
          <div className="rounded-xl p-3 bg-[#E8F5FE]/65 border border-[#BAE3FC]">
            <p className="font-display text-[18px] font-extrabold text-[#0077C8]">
              {s.all.success.toLocaleString('uk-UA')}
            </p>
            <p className="text-[10px] font-bold text-[#334155]">
              legendary {data.tiers.legendary} · epic {data.tiers.epic} · rare {data.tiers.rare}
            </p>
          </div>
        </div>
      </section>

      {/* Daily Craft History (Last 14 Days) */}
      {data.by_day.length > 0 && (
        <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-2.5">
          <h3 className="font-display text-[13.5px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-[#0098EA]" />
            Динаміка крафтів та спалення (останні {data.by_day.length} днів)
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
                    +{row.crafted} крафт / -{row.burned} спал.
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Crafted / Rare Models Table */}
      <section className="ton-card rounded-2xl p-3.5 sm:p-4 space-y-2.5">
        <h3 className="font-display text-[13.5px] font-extrabold text-[#0B1120] flex items-center gap-1.5">
          <Layers className="w-4 h-4 text-[#0098EA]" />
          Крафтові та рідкісні моделі ({data.crafted_models.length})
        </h3>
        {data.crafted_models.length === 0 ? (
          <p className="text-xs text-[#64748B] text-center py-4">
            Для цієї колекції рідкісні моделі ще завантажуються.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[#64748B] text-[10.5px]">
                  <th className="text-left py-2 font-bold">Модель</th>
                  <th className="text-right py-2 font-bold">Живих</th>
                  <th className="text-right py-2 font-bold">Продаються</th>
                  <th className="text-right py-2 font-bold">Остання продажа</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {data.crafted_models.map((m) => (
                  <tr
                    key={m.name}
                    onClick={() => {
                      haptic('light');
                      onInspectModel(data.short_name, m.name);
                    }}
                    className="hover:bg-[#E8F5FE]/50 cursor-pointer transition-colors"
                  >
                    <td className="py-2 pr-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <img
                          src={m.photo_url}
                          alt={m.name}
                          loading="lazy"
                          className="w-8 h-8 rounded-lg object-contain bg-white border border-[#E2E8F0] p-0.5 shrink-0"
                        />
                        <div className="min-w-0">
                          <span className="font-extrabold text-[#0B1120] truncate block">
                            {m.name}
                          </span>
                          <span className="inline-block px-1.5 py-0.2 rounded bg-[#E8F5FE] text-[#0077C8] text-[9px] font-extrabold">
                            {m.tier} · {m.rarity_percent}%
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="py-2 text-right font-bold text-[#0B1120]">{m.alive}</td>
                    <td className="py-2 text-right font-extrabold text-[#0098EA]">
                      {m.min_price ? `${m.on_sale_count} · від ${formatTon(m.min_price, 1)} TON` : 'немає'}
                    </td>
                    <td className="py-2 text-right font-bold text-[#334155]">
                      {m.last_sale_price ? (
                        <span>
                          {formatTon(m.last_sale_price, 1)} TON{' '}
                          <span className="text-[10px] text-[#64748B]">· {m.last_sale_ago}</span>
                        </span>
                      ) : (
                        '—'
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
