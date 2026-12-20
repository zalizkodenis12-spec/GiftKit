"""Background Sniper Engine evaluating live listings against user rules."""

from __future__ import annotations

import asyncio
import html
import time
from typing import Any, Awaitable, Callable

import httpx
from loguru import logger

from backend.config import IS_VERCEL, base_settings, runtime_config
from backend.database import db
from backend.models import AnalyzedListing
from backend.services import auth_service
from backend.services.analytics_engine import analytics_engine
from backend.services.auth_service import DEFAULT_ADMIN_USER_ID
from backend.services.cloud_store import cloud_store
from backend.services.portals_client import is_valid_uuid, portals_client, to_float, to_int
from backend.services.visual_analyzer import visual_analyzer
from backend.services.ws_manager import ws_manager


TON_RANGE_BOUNDS: dict[str, tuple[float, float]] = {
    "1-100": (1.0, 100.0),
    "100-250": (100.0, 250.0),
    "250-500": (250.0, 500.0),
    "500-1000": (500.0, 1000.0),
    "1000+": (1000.0, 1_000_000.0),
}


def _price_in_ton_ranges(price: float, ranges: list[str]) -> str | None:
    """Return matching range label if price sits inside any user-selected TON band."""
    for r in ranges:
        bounds = TON_RANGE_BOUNDS.get(r)
        if bounds and bounds[0] <= price <= bounds[1]:
            return r
    return None


def _real_collection_floor(listing: AnalyzedListing) -> float:
    """Return the true lowest live collection floor (NEVER inflated by thin model_floor)."""
    candidates: list[float] = []
    if listing.collection_floor and listing.collection_floor > 0:
        candidates.append(float(listing.collection_floor))
    for mp in listing.market_prices or []:
        if mp.is_live and mp.floor_price and mp.floor_price > 0:
            candidates.append(float(mp.floor_price))
    return min(candidates) if candidates else 0.0


MAX_DAILY_ALERTS = 20


def _is_elite_number(number: int) -> str | None:
    """Return Ukrainian label ONLY for truly elite numbers (12345, 23456, 121212, 777, 7777, 8888). Zero junk."""
    if number <= 0:
        return None
    s = str(int(number))
    n = len(s)

    # 1. All digits identical (len >= 3): 777, 888, 999, 1111, 7777, 77777
    if n >= 3 and len(set(s)) == 1:
        return f"Солідний номер #{s}"

    # 2. Strictly sequential ascending or descending (len >= 4): 1234, 12345, 23456, 54321, 98765
    if n >= 4:
        diffs = [int(s[i + 1]) - int(s[i]) for i in range(n - 1)]
        if all(d == 1 for d in diffs) or all(d == -1 for d in diffs):
            return f"Послідовні цифри #{s}"

    # 3. Strictly alternating two digits (len >= 4): 1212, 121212, 4545, 78787, 101010
    if n >= 4 and s[0] != s[1]:
        if all(s[i] == (s[0] if i % 2 == 0 else s[1]) for i in range(n)):
            return f"Чередування цифр #{s}"

    # 4. Contains 777 (in <= 5-digit number) or 4+ identical digits in a row (e.g. 7777, 8888, 17777)
    if (n <= 5 and "777" in s) or any((d * 4) in s for d in "0123456789"):
        return f"Елітні повтори #{s}"

    return None


def _collect_gem_reasons(
    listing: AnalyzedListing,
    allow_monochrome_premium: bool = False,
) -> list[str]:
    """Return crisp Ukrainian reasons ONLY when the NFT is strictly at/below its real collection floor."""
    if not listing.is_live:
        return []
    real_floor = _real_collection_floor(listing)
    if real_floor <= 0 or listing.price > real_floor:
        return []
    if listing.verdict == "OVERPRICED" or listing.net_profit_ton <= 0:
        return []

    reasons: list[str] = []

    # 1. Strictly below real collection floor (-12%+)
    if listing.price <= real_floor * 0.88:
        pct_below = round((1.0 - listing.price / real_floor) * 100.0, 1)
        reasons.append(f"Нижче флора колекції (-{pct_below}%)")

    # 2. True Monochrome strictly at or below real collection floor
    if listing.is_monochrome and listing.visual_score >= 7.0:
        reasons.append("Монохром по/нижче флора")

    # 3. Strictly Elite Number (12345, 121212, 777, 7777) strictly at or below real collection floor
    elite_lbl = _is_elite_number(listing.number)
    if elite_lbl:
        reasons.append(elite_lbl)

    return reasons


_ALERT_I18N: dict[str, dict[str, str]] = {
    "ua": {
        "signal_header": "СНАЙПЕР-СИГНАЛ",
        "rule": "Правило",
        "listing_price": "Ціна лота",
        "collection_floor": "Флор колекції",
        "model_floor": "Флор моделі",
        "fair_value": "Справедлива ціна (Fair Value)",
        "discount": "знижка",
        "net_profit": "Чистий профіт після комісій",
        "sell_on": "продаж на",
        "liquidity": "Ліквідність",
        "sales_24h": "Продажів 24г",
        "recent_sales": "Останні продажі",
        "visual": "Візуал",
        "monochrome": "Монохром",
        "nice_number": "Красивий номер",
        "symbol_icon": "Фонова іконка",
        "why_good": "Чому годний",
        "trend_24h": "Тренд 24г",
        "rare_combo": "Рідкісне комбо",
        "thin_floor": "Тонкий стакан",
        "vision_note": "Оцінка візуалу",
        "trait_analysis": "Трейт-аналіз",
        "attr_model": "Модель",
        "attr_backdrop": "Фон",
        "attr_symbol": "Символ",
        "attr_floor": "флор",
        "attr_default": "Атрибути: Стандартні",
        "verdict": "Вердикт",
    },
    "ru": {
        "signal_header": "СНАЙПЕР-СИГНАЛ",
        "rule": "Правило",
        "listing_price": "Цена лота",
        "collection_floor": "Флор коллекции",
        "model_floor": "Флор модели",
        "fair_value": "Справедливая цена (Fair Value)",
        "discount": "скидка",
        "net_profit": "Чистый профит после комиссий",
        "sell_on": "продажа на",
        "liquidity": "Ликвидность",
        "sales_24h": "Продаж 24ч",
        "recent_sales": "Последние продажи",
        "visual": "Визуал",
        "monochrome": "Монохром",
        "nice_number": "Красивый номер",
        "symbol_icon": "Фоновая иконка",
        "why_good": "Почему годный",
        "trend_24h": "Тренд 24ч",
        "rare_combo": "Редкое комбо",
        "thin_floor": "Тонкий стакан",
        "vision_note": "Оценка визуала",
        "trait_analysis": "Трейт-анализ",
        "attr_model": "Модель",
        "attr_backdrop": "Фон",
        "attr_symbol": "Символ",
        "attr_floor": "флор",
        "attr_default": "Атрибуты: Стандартные",
        "verdict": "Вердикт",
    },
    "en": {
        "signal_header": "SNIPER SIGNAL",
        "rule": "Rule",
        "listing_price": "Listing price",
        "collection_floor": "Collection floor",
        "model_floor": "Model floor",
        "fair_value": "Fair Value",
        "discount": "discount",
        "net_profit": "Net profit",
        "sell_on": "sell on",
        "liquidity": "Liquidity",
        "sales_24h": "Sales 24h",
        "recent_sales": "Recent sales",
        "visual": "Visual",
        "monochrome": "Monochrome",
        "nice_number": "Nice number",
        "symbol_icon": "Backdrop symbol",
        "why_good": "Edge",
        "trend_24h": "24h Trend",
        "rare_combo": "Rare combo",
        "thin_floor": "Thin orderbook",
        "vision_note": "Visual assessment",
        "trait_analysis": "Trait analysis",
        "attr_model": "Model",
        "attr_backdrop": "Backdrop",
        "attr_symbol": "Symbol",
        "attr_floor": "floor",
        "attr_default": "Attributes: Standard",
        "verdict": "Verdict",
    },
}


def format_telegram_alert_html(
    listing: AnalyzedListing,
    rule_name: str = "Снайпер PRO",
    lang: str = "ua",
) -> str:
    """Format crisp zero-emoji Telegram HTML alert card localized in ua | ru | en."""
    clean_lang = str(lang or "ua").strip().lower()
    t = _ALERT_I18N.get(clean_lang, _ALERT_I18N["ua"])

    title = html.escape(f"{listing.collection_name} #{listing.number}")
    rule_esc = html.escape(rule_name)
    mode_tag = "DRY RUN" if runtime_config.dry_run else "LIVE"

    label_map = {
        "model": t["attr_model"],
        "backdrop": t["attr_backdrop"],
        "symbol": t["attr_symbol"],
    }
    attrs_lines: list[str] = []
    for attr in listing.attributes:
        lbl = label_map.get(attr.type, attr.type)
        attrs_lines.append(
            f"  - {lbl}: <b>{html.escape(attr.value)}</b> ({attr.rarity_percent}% | {t['attr_floor']} {attr.trait_floor} TON)"
        )
    attrs_block = "\n".join(attrs_lines) if attrs_lines else f"  - {t['attr_default']}"

    sales_block = ", ".join(f"{s.price} TON" for s in listing.recent_sales[:3]) or f"{listing.collection_floor} TON"

    # Visual & harmony line (zero emojis)
    visual_details: list[str] = []
    if listing.is_monochrome:
        visual_details.append(t["monochrome"])
    if listing.harmony_label and listing.harmony_label != "Монохром":
        visual_details.append(listing.harmony_label)
    if not visual_details and listing.visual_tag:
        visual_details.append(listing.visual_tag)
    visual_suffix = f" ({html.escape(' / '.join(visual_details))})" if visual_details else ""
    visual_line = f"\n<b>{t['visual']}:</b> <b>{listing.visual_score:.1f}/10</b>{visual_suffix}"

    # Nice number line
    number_text = listing.number_pattern or (
        f"{listing.number_badge} #{listing.number}" if listing.number_badge else None
    )
    number_bonus_txt = f" (+{listing.number_bonus_percent:.0f}%)" if listing.number_bonus_percent > 0 else ""
    badge_line = (
        f"\n<b>{t['nice_number']}:</b> {html.escape(number_text)}{number_bonus_txt}"
        if number_text
        else ""
    )

    # Background symbol (icon) line
    symbol_bonus_txt = f" (+{listing.symbol_bonus_percent:.0f}%)" if listing.symbol_bonus_percent > 0 else ""
    symbol_line = (
        f"\n<b>{t['symbol_icon']}:</b> {html.escape(listing.symbol_badge)}{symbol_bonus_txt}"
        if listing.symbol_badge
        else ""
    )

    # Exact reason why this deal passed the strict filter
    reasons = _collect_gem_reasons(listing)
    reasons_line = (
        f"\n<b>{t['why_good']}:</b> {html.escape(' + '.join(reasons[:3]))}"
        if reasons
        else ""
    )

    # 24h Trend line
    trend_line = ""
    if listing.trend_label:
        trend_line = f"\n<b>{t['trend_24h']}:</b> {html.escape(listing.trend_label)} (+{listing.trend_boost_percent:.0f}%)"

    combo_line = (
        f"\n<b>{t['rare_combo']}:</b> {html.escape(listing.combo_label)}"
        if listing.is_rare_combo and listing.combo_label
        else ""
    )
    thin_line = (
        f"\n<b>{t['thin_floor']}:</b> {html.escape(listing.thin_floor_warning)}"
        if listing.thin_floor_warning
        else ""
    )
    vision_note = (
        f"\n<i>{t['vision_note']}: {html.escape(listing.ai_vision_comment)}</i>"
        if listing.ai_vision_comment
        else ""
    )

    return (
        f"<b>{t['signal_header']} [{mode_tag}]</b>\n"
        f"{t['rule']}: <i>{rule_esc}</i>{reasons_line}\n\n"
        f"<b>{title}</b> ({listing.market.upper()})\n"
        f"{t['listing_price']}: <b>{listing.price} TON</b>\n"
        f"{t['collection_floor']}: <b>{listing.collection_floor} TON</b> | {t['model_floor']}: <b>{listing.model_floor} TON</b>\n"
        f"{t['fair_value']}: <b>{listing.fair_value} TON</b> ({t['discount']} <b>{listing.discount_percent:+.1f}%</b>)\n"
        f"{t['net_profit']}: <b>{listing.net_profit_ton:+.2f} TON ({listing.net_profit_percent:+.1f}%)</b> -> {t['sell_on']} <b>{listing.best_sell_market.upper()}</b>\n"
        f"{t['liquidity']}: <b>{listing.liquidity_score}/100</b> | {t['sales_24h']}: <b>{listing.sales_24h}</b>\n"
        f"{t['recent_sales']}: <code>{sales_block}</code>"
        f"{visual_line}{badge_line}{symbol_line}{trend_line}{combo_line}{thin_line}{vision_note}\n\n"
        f"<b>{t['trait_analysis']}:</b>\n{attrs_block}\n\n"
        f"{t['verdict']}: <b>{html.escape(listing.verdict_label)}</b>"
    )


def format_arbitrage_alert_html(opp: Any) -> str:
    """Format strictly zero-emoji Telegram HTML alert for Trigger 5 (Arbitrage >15%)."""
    mode_tag = "DRY RUN" if runtime_config.dry_run else "LIVE"
    col_name = html.escape(str(getattr(opp, "collection_name", "") or "Gift"))
    num = int(getattr(opp, "number", 0) or 0)
    title = f"{col_name} #{num}" if num > 0 else col_name
    buy_mkt = html.escape(str(getattr(opp, "buy_market", "") or "").upper())
    sell_mkt = html.escape(str(getattr(opp, "sell_market", "") or "").upper())
    buy_price = float(getattr(opp, "buy_price", 0.0) or 0.0)
    sell_price = float(getattr(opp, "sell_price", 0.0) or 0.0)
    net_profit = float(getattr(opp, "net_profit_ton", 0.0) or 0.0)
    roi_pct = float(getattr(opp, "roi_percent", 0.0) or 0.0)
    liq = int(getattr(opp, "liquidity_score", 0) or 0)
    model_name = str(getattr(opp, "model_name", "") or "").strip()
    model_line = f"\nМодель: <b>{html.escape(model_name)}</b>" if model_name else ""

    return (
        f"<b>АРБІТРАЖ-ТРИГЕР [{mode_tag}]</b>\n"
        f"Правило: <i>Арбітраж-тригер (&gt;15% чистий профіт)</i>\n\n"
        f"<b>{title}</b>{model_line}\n"
        f"Купити на <b>{buy_mkt}</b> за <b>{buy_price:.2f} TON</b> -&gt; "
        f"Продати на <b>{sell_mkt}</b> за <b>{sell_price:.2f} TON</b> | "
        f"Чистий профіт <b>+{net_profit:.2f} TON (+{roi_pct:.1f}%)</b>\n"
        f"Ліквідність колекції: <b>{liq}/100</b>"
    )


async def _verify_live_orderbook_floor(listing: AnalyzedListing) -> float:
    """Fetch the live Portals price_asc orderbook (top 5) so we NEVER trust a stale cached /collections floor."""
    current_floor = _real_collection_floor(listing)
    if not is_valid_uuid(listing.collection_id):
        return current_floor
    try:
        top_lots = await portals_client.search_nfts(
            limit=5,
            sort="price_asc",
            collection_ids=listing.collection_id,
            force_refresh=True,
        )
        other_prices: list[float] = []
        all_prices: list[float] = []
        for r in top_lots or []:
            p = round(to_float(r.get("price"), 0.0), 2)
            if p <= 0:
                continue
            all_prices.append(p)
            rid = str(r.get("id") or "")
            rnum = to_int(r.get("external_collection_number"), -1)
            if rid != listing.id and rnum != listing.number:
                other_prices.append(p)
        # True live floor = cheapest OTHER listing in the live orderbook (so our lot isn't compared against stale 7.5 when orderbook is 7.23!)
        live_floor = min(other_prices) if other_prices else (min(all_prices) if all_prices else current_floor)
        if live_floor > 0:
            listing.collection_floor = round(live_floor, 2)
            for mp in listing.market_prices or []:
                if mp.market == "portals":
                    mp.floor_price = round(live_floor, 2)
            return round(live_floor, 2)
    except Exception as exc:
        logger.debug(f"Live orderbook floor check skipped for {listing.short_name}: {exc}")
    return current_floor


def _detect_pro_trigger(listing: AnalyzedListing) -> tuple[str, str, str] | None:
    """Evaluate ONLY the 3 ultra-elite 24/7 triggers (strictly zero junk, zero arbitrage)."""
    if not listing.is_live or listing.verdict == "OVERPRICED" or listing.liquidity_score < 45:
        return None
    real_floor = _real_collection_floor(listing)
    if real_floor <= 0 or listing.price > real_floor:
        return None

    # 1. Нижче флора (Помилка продавця): strictly -12%+ BELOW real collection floor
    if listing.price <= real_floor * 0.88 and listing.net_profit_ton >= 0.5:
        below_pct = round((1.0 - listing.price / real_floor) * 100.0, 1)
        return (
            "below_floor",
            f"Нижче флора (-{below_pct:.0f}%)",
            f"-{below_pct:.0f}% від реального флора {real_floor:.2f} TON | Профіт +{listing.net_profit_ton:.2f} TON",
        )

    # 2. Справжній Монохром строго по/нижче флора
    if (
        listing.is_monochrome
        and listing.visual_score >= 7.0
        and listing.price < listing.fair_value
        and listing.net_profit_ton >= 0.3
    ):
        return (
            "monochrome_sniper",
            f"Монохром по флору ({listing.visual_score:.1f}/10)",
            f"Монохром {listing.visual_score:.1f}/10 за {listing.price:.2f} TON (флор {real_floor:.2f} TON) | Профіт +{listing.net_profit_ton:.2f} TON",
        )

    # 3. Ультра-елітний номер (12345, 23456, 121212, 777, 7777, 8888) строго по/нижче флора
    elite_lbl = _is_elite_number(listing.number)
    if elite_lbl and listing.net_profit_ton >= 0.3:
        return (
            "elite_number_floor",
            f"Елітний номер по флору ({elite_lbl})",
            f"{elite_lbl} за {listing.price:.2f} TON (флор {real_floor:.2f} TON) | Профіт +{listing.net_profit_ton:.2f} TON",
        )

    return None


class SniperEngine:
    """Evaluates live analyzed listings against active DB sniper rules."""

    def __init__(self) -> None:
        self._task: asyncio.Task[None] | None = None
        self._running = False
        self._seen_keys: set[str] = set()
        self._last_rule_alert_ts: dict[int, float] = {}
        self._last_col_mistake_ts: dict[str, float] = {}
        self._last_trigger_col_ts: dict[str, float] = {}
        self._known_collections: set[str] = set()
        self._bought_ids: set[str] = set()
        self._daily_alert_day: str = ""
        self._daily_alert_count: int = 0
        self._send_tg_alert: Callable[..., Awaitable[bool]] | None = None
        self._send_arb_alert: Callable[..., Awaitable[bool]] | None = None

    async def _check_new_collection_drops(self, admin_uid: str) -> None:
        """Detect brand-new Telegram Gift collections 24/7 and push instant notification."""
        try:
            cols = await analytics_engine.get_collections_summary(limit=250)
            if not cols:
                return
            current_slugs = {c.short_name for c in cols if c.short_name}
            if not self._known_collections:
                self._known_collections = set(current_slugs)
                return
            new_slugs = current_slugs - self._known_collections
            if not new_slugs:
                return
            self._known_collections.update(new_slugs)
            for c in cols:
                if c.short_name not in new_slugs:
                    continue
                dedup_key = f"new_col_drop:{c.short_name}"
                if cloud_store.is_configured and await cloud_store.is_alert_seen(dedup_key):
                    continue
                if cloud_store.is_configured:
                    await cloud_store.mark_alert_seen(dedup_key)
                msg = (
                    f"<b>НОВИЙ ДРОП КОЛЕКЦІЇ В TELEGRAM</b>\n\n"
                    f"Колекція: <b>{html.escape(c.name)}</b>\n"
                    f"Стартовий флор: <b>{c.floor_price} TON</b>\n"
                    f"Тираж: <b>{c.supply:,}</b> | На продажі: <b>{c.listed_count:,}</b>\n"
                    f"Відкрийте GiftKit Сканер, щоб переглянути перші лоти."
                )
                bot_token = runtime_config.tg_bot_token or base_settings.tg_bot_token
                if bot_token and admin_uid:
                    async with httpx.AsyncClient(timeout=8.0) as client:
                        await client.post(
                            f"https://api.telegram.org/bot{bot_token}/sendMessage",
                            json={"chat_id": admin_uid, "text": msg, "parse_mode": "HTML"},
                        )
        except Exception as exc:
            logger.debug(f"New collection drop check skipped: {exc}")

    async def _get_today_alert_count(self, user_id: str) -> int:
        today = time.strftime("%Y-%m-%d", time.gmtime())
        if self._daily_alert_day != today:
            self._daily_alert_day = today
            self._daily_alert_count = 0
            try:
                recent_logs = await db.list_alert_logs(limit=40, user_id=user_id)
                self._daily_alert_count = sum(
                    1
                    for lg in recent_logs
                    if str(lg.get("created_at") or "").startswith(today)
                    and bool(lg.get("telegram_sent", True))
                )
            except Exception:
                pass
        return self._daily_alert_count

    def register_telegram_sender(
        self, sender: Callable[..., Awaitable[bool]]
    ) -> None:
        self._send_tg_alert = sender

    def register_arbitrage_sender(
        self, sender: Callable[..., Awaitable[bool]]
    ) -> None:
        self._send_arb_alert = sender

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._task = asyncio.create_task(self._loop(), name="sniper_engine_loop")
        logger.info("SniperEngine started")

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    @staticmethod
    def _listing_matches_rule(listing: AnalyzedListing, rule: dict[str, Any]) -> bool:
        if not rule.get("enabled", True):
            return False

        col_filter = (rule.get("collection_short_name") or "").strip().lower()
        if col_filter and listing.short_name != col_filter:
            return False

        if listing.price > float(rule.get("max_price", 999999)):
            return False

        if listing.discount_percent < float(rule.get("min_discount_percent", 0)):
            return False

        if rule.get("rare_combo_only") and not listing.is_rare_combo:
            return False

        if rule.get("monochrome_only") and not listing.is_monochrome:
            return False

        markets = [str(m).lower() for m in (rule.get("markets") or [])]
        if markets and listing.market.lower() not in markets:
            return False

        model_f = (rule.get("model_filter") or "").strip().lower()
        if model_f:
            has_model = any(
                a.type == "model" and model_f in a.value.lower() for a in listing.attributes
            )
            if not has_model:
                return False

        backdrop_f = (rule.get("backdrop_filter") or "").strip().lower()
        if backdrop_f:
            has_bg = any(
                a.type == "backdrop" and backdrop_f in a.value.lower() for a in listing.attributes
            )
            if not has_bg:
                return False

        return True

    async def _sync_with_remote_webapp(
        self,
        user_id: str,
        pushed_alerts: list[dict[str, Any]] | None = None,
    ) -> None:
        """Bi-directional state & alert sync between local @GiftKit_bot process and Vercel webapp."""
        if IS_VERCEL:
            return
        url = runtime_config.webapp_url.strip().rstrip("/")
        if not url.startswith("https://") or url in ("https://t.me", "https://your-miniapp-domain.com"):
            return

        endpoint = f"{url}/api/internal/bot-sync"
        headers = {"X-Bot-Sync-Signature": auth_service.get_bot_sync_signature()}
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(3.0, connect=2.0)) as client:
                if pushed_alerts:
                    local_env = await db.export_user_state(user_id)
                    await client.post(
                        endpoint,
                        headers=headers,
                        json={
                            "user_id": user_id,
                            "state_envelope": local_env,
                            "alerts": pushed_alerts,
                        },
                    )
                else:
                    resp = await client.get(endpoint, headers=headers, params={"user_id": user_id})
                    if resp.status_code == 200:
                        data = resp.json()
                        remote_env = data.get("state_envelope")
                        if isinstance(remote_env, dict):
                            await db.import_user_state(user_id, remote_env)
        except Exception as exc:
            logger.debug(f"Remote bot-sync skipped: {exc}")

    async def _gather_candidates_for_rules(self, rules: list[dict[str, Any]]) -> list[AnalyzedListing]:
        """Fetch live listings tailored to every active rule (including 50-500+ TON & specific collections)."""
        pool: list[AnalyzedListing] = []
        seen_ids: set[str] = set()

        def _merge(batch: list[AnalyzedListing]) -> None:
            for item in batch:
                if item.id and item.id not in seen_ids:
                    seen_ids.add(item.id)
                    pool.append(item)

        # 1. General freshest & best-discount pool
        has_visual_rule = any(
            bool(r.get("monochrome_only") or r.get("rare_combo_only") or r.get("backdrop_filter"))
            for r in rules
        )
        try:
            base_items = await analytics_engine.get_analyzed_listings(sort="discount_desc", limit=60)
            _merge(base_items)
        except Exception as exc:
            logger.debug(f"Sniper base pool fetch skipped: {exc}")

        if has_visual_rule:
            try:
                newest_items = await analytics_engine.get_analyzed_listings(sort="newest", limit=50)
                _merge(newest_items)
            except Exception as exc:
                logger.debug(f"Sniper newest pool fetch skipped: {exc}")

        # 2. Targeted fetches for specific collections in rules
        target_cols: dict[str, float] = {}
        target_models: dict[str, tuple[str | None, float]] = {}
        high_budget_caps: list[float] = []

        for r in rules:
            col = (r.get("collection_short_name") or "").strip().lower()
            max_p = float(r.get("max_price") or 500.0)
            model_f = (r.get("model_filter") or "").strip()
            if col:
                target_cols[col] = max(target_cols.get(col, 0.0), max_p)
            elif max_p >= 25.0:
                high_budget_caps.append(max_p)
            if model_f:
                target_models[model_f.lower()] = (col or None, max_p)

        for col_short, max_p in list(target_cols.items())[:5]:
            try:
                col_items = await analytics_engine.get_analyzed_listings(
                    collection=col_short,
                    max_price=max_p,
                    sort="price_asc",
                    limit=35,
                )
                _merge(col_items)
            except Exception as exc:
                logger.debug(f"Sniper targeted collection {col_short} skipped: {exc}")

        for model_q, (col_opt, max_p) in list(target_models.items())[:3]:
            try:
                m_items = await analytics_engine.get_analyzed_listings(
                    collection=col_opt,
                    search=model_q,
                    max_price=max_p,
                    sort="price_asc",
                    limit=25,
                )
                _merge(m_items)
            except Exception as exc:
                logger.debug(f"Sniper targeted model {model_q} skipped: {exc}")

        # 3. High-budget sweep (e.g. rules with max_price = 50, 100, 300, 1000 TON across "All collections")
        if high_budget_caps:
            top_cap = max(high_budget_caps)
            low_band = round(max(15.0, min(top_cap * 0.25, 120.0)), 1)
            try:
                mid_high = await analytics_engine.get_analyzed_listings(
                    min_price=low_band,
                    max_price=top_cap,
                    sort="price_asc",
                    limit=40,
                )
                _merge(mid_high)
            except Exception as exc:
                logger.debug(f"Sniper high-budget range fetch skipped: {exc}")

            # Also inspect top 2 liquid collections whose floor sits in the user's target budget band
            try:
                all_cols = await analytics_engine.get_collections_summary(sort="volume_desc", limit=120)
                band_cols = [
                    c for c in all_cols
                    if low_band * 0.7 <= c.floor_price <= top_cap * 1.05
                    and c.short_name not in target_cols
                    and c.liquidity_score >= 45
                ][:2]
                for bc in band_cols:
                    b_items = await analytics_engine.get_analyzed_listings(
                        collection=bc.short_name,
                        max_price=top_cap,
                        sort="price_asc",
                        limit=25,
                    )
                    _merge(b_items)
            except Exception as exc:
                logger.debug(f"Sniper high-budget collections sweep skipped: {exc}")

        if has_visual_rule and pool:
            try:
                await analytics_engine._enrich_listings_with_visuals(pool[:72], max_pixel_targets=68)
            except Exception as exc:
                logger.debug(f"Sniper extended visual enrichment skipped: {exc}")

        pool.sort(key=lambda x: (x.is_monochrome, x.discount_percent, x.net_profit_percent), reverse=True)
        return pool

    async def evaluate_once(self, target_user_ids: list[str] | None = None) -> list[dict[str, Any]]:
        """Run one scan cycle across active sniper rules (works both locally and 24/7 on Vercel Cron)."""
        admin_uid = (runtime_config.tg_admin_chat_id or DEFAULT_ADMIN_USER_ID).strip() or DEFAULT_ADMIN_USER_ID
        if not IS_VERCEL:
            await self._sync_with_remote_webapp(admin_uid)

        user_ids: list[str] = []
        if target_user_ids:
            user_ids = [str(u).strip() for u in target_user_ids if str(u).strip()]
        else:
            cloud_users = await cloud_store.list_active_users() if cloud_store.is_configured else []
            user_ids = list(dict.fromkeys([*cloud_users, admin_uid]))

        # Hydrate latest user rules from persistent CloudStore (crucial for Vercel cold starts!)
        if cloud_store.is_configured:
            for uid in user_ids:
                try:
                    env = await cloud_store.load_user_state(uid)
                    if isinstance(env, dict):
                        await db.import_user_state(uid, env)
                except Exception as exc:
                    logger.debug(f"CloudStore hydrate skipped for {uid}: {exc}")

        rules: list[dict[str, Any]] = []
        for uid in user_ids:
            user_rules = await db.list_sniper_rules(user_id=uid)
            for r in user_rules:
                if r.get("enabled"):
                    rules.append(r)

        if not rules:
            rules = []

        triggered_alerts: list[dict[str, Any]] = []
        triggered_rule_ids: set[int] = set()
        now_ts = time.time()

        # 24/7 New Telegram Gift Collection Drop Check
        await self._check_new_collection_drops(admin_uid)

        # Strict daily cap: maximum 20 genuinely killer alerts per day (0 spam!)
        daily_sent_so_far = await self._get_today_alert_count(admin_uid)
        if daily_sent_so_far >= MAX_DAILY_ALERTS:
            return []

        # --- ELITE 24/7 LIVE SNIPER (ONLY: Below Floor -12%+, True Monochrome at floor, Elite Number at floor; ZERO Arbitrage) ---
        mistake_ranges = runtime_config.mistake_ton_ranges
        if runtime_config.mistake_sniper_enabled and daily_sent_so_far < MAX_DAILY_ALERTS:
            try:
                newest_batch, disc_batch, cheap_batch = await asyncio.gather(
                    analytics_engine.get_analyzed_listings(sort="newest", limit=50),
                    analytics_engine.get_analyzed_listings(sort="discount_desc", limit=50),
                    analytics_engine.get_analyzed_listings(sort="price_asc", limit=50),
                )
                pro_pool: dict[str, AnalyzedListing] = {}
                for it in [*newest_batch, *disc_batch, *cheap_batch]:
                    if it.id and it.id not in pro_pool:
                        pro_pool[it.id] = it

                # Rank by deepest real discount / net profit so strongest signal fires first
                ranked_pro = sorted(
                    pro_pool.values(),
                    key=lambda x: (
                        (1.0 - x.price / _real_collection_floor(x))
                        if _real_collection_floor(x) > 0
                        else -999.0,
                        x.net_profit_percent,
                    ),
                    reverse=True,
                )

                pro_alerts_sent = 0
                for listing in ranked_pro:
                    if daily_sent_so_far + pro_alerts_sent >= MAX_DAILY_ALERTS:
                        break
                    # Respect optional TON band filter if user configured specific bands
                    if mistake_ranges and not _price_in_ton_ranges(listing.price, mistake_ranges):
                        continue

                    trig = _detect_pro_trigger(listing)
                    if not trig:
                        continue
                    trig_key, rule_label, trig_summary = trig

                    # Per-(trigger, collection) cooldown (45 min) so daily 20 slots stay elite all day
                    cd_key = f"{trig_key}:{listing.short_name}"
                    if now_ts - self._last_trigger_col_ts.get(cd_key, 0.0) < 2700.0:
                        continue

                    dedup_key = f"pro:{trig_key}:{admin_uid}:{listing.tg_id or listing.id}"
                    if dedup_key in self._seen_keys:
                        continue
                    if cloud_store.is_configured and await cloud_store.is_alert_seen(dedup_key):
                        self._seen_keys.add(dedup_key)
                        continue

                    # LIVE ORDERBOOK FLOOR VERIFICATION: kill stale cached /collections floor discrepancies (e.g. 7.50 vs real 7.23!)
                    await _verify_live_orderbook_floor(listing)
                    recheck = _detect_pro_trigger(listing)
                    if not recheck:
                        logger.info(
                            f"Sniper vetoed stale-floor {listing.collection_name} #{listing.number} "
                            f"(price={listing.price}, live_floor={listing.collection_floor})"
                        )
                        continue
                    trig_key, rule_label, trig_summary = recheck

                    if len(self._seen_keys) > 2000:
                        self._seen_keys.clear()
                    self._seen_keys.add(dedup_key)
                    self._last_trigger_col_ts[cd_key] = now_ts
                    self._last_col_mistake_ts[listing.short_name] = now_ts
                    if cloud_store.is_configured:
                        await cloud_store.mark_alert_seen(dedup_key)

                    admin_lang = await cloud_store.get_user_language(admin_uid)
                    tg_html = format_telegram_alert_html(listing, rule_label, lang=admin_lang)
                    tg_sent = False
                    if self._send_tg_alert:
                        try:
                            tg_sent = await self._send_tg_alert(listing, rule_label, chat_id=admin_uid, lang=admin_lang)
                        except TypeError:
                            try:
                                tg_sent = await self._send_tg_alert(listing, rule_label, chat_id=admin_uid)
                            except TypeError:
                                tg_sent = await self._send_tg_alert(listing, rule_label)
                        except Exception as exc:
                            logger.warning(f"Pro sniper Telegram dispatch error: {exc}")

                    real_floor = _real_collection_floor(listing)
                    log_entry = await db.add_alert_log(
                        alert_type=f"pro_{trig_key}",
                        rule_id=None,
                        rule_name=rule_label,
                        listing_id=listing.id,
                        title=f"{listing.collection_name} #{listing.number} за {listing.price} TON (флор {real_floor:.2f} TON)",
                        summary=trig_summary,
                        payload=listing.model_dump(),
                        telegram_html=tg_html,
                        telegram_sent=tg_sent,
                        user_id=admin_uid,
                    )
                    await ws_manager.broadcast("sniper_alert", log_entry)
                    triggered_alerts.append(log_entry)
                    pro_alerts_sent += 1
                    self._daily_alert_count += 1
                    # Max 1 elite pro alert per scan cycle so top 20/day are spaced cleanly
                    if pro_alerts_sent >= 1:
                        break
            except Exception as exc:
                logger.debug(f"Pro live sniper sweep skipped: {exc}")

        if not rules:
            if triggered_alerts and not IS_VERCEL:
                await self._sync_with_remote_webapp(admin_uid, pushed_alerts=triggered_alerts)
            return triggered_alerts

        listings = await self._gather_candidates_for_rules(rules)

        for listing in listings:
            # Strict live + liquidity + real collection floor guard (NEVER above real collection floor!)
            if not listing.is_live or listing.liquidity_score < 45:
                continue

            real_floor = _real_collection_floor(listing)
            if real_floor <= 0 or listing.price > real_floor:
                continue

            for rule in rules:
                if not self._listing_matches_rule(listing, rule):
                    continue

                is_mono_rule = bool(rule.get("monochrome_only"))
                pre_reasons = _collect_gem_reasons(listing, allow_monochrome_premium=is_mono_rule)
                if not pre_reasons:
                    continue

                rule_uid = str(rule.get("user_id") or admin_uid).strip()
                rule_id = int(rule["id"])
                if now_ts - self._last_rule_alert_ts.get(rule_id, 0.0) < 900.0:
                    continue

                dedup_key = f"{rule_uid}:{rule_id}:{listing.tg_id or listing.id}"
                if dedup_key in self._seen_keys:
                    continue
                if cloud_store.is_configured and await cloud_store.is_alert_seen(dedup_key):
                    self._seen_keys.add(dedup_key)
                    continue

                if len(self._seen_keys) > 2000:
                    self._seen_keys.clear()
                self._seen_keys.add(dedup_key)

                # FINAL GATE: verify finalist with AI Vision / Pixel CV (strict 3.5s budget)
                try:
                    attrs_dicts = [{"type": a.type, "value": a.value} for a in listing.attributes]
                    ai_res = await asyncio.wait_for(
                        visual_analyzer.evaluate_with_ai_vision(
                            photo_url=listing.photo_url,
                            collection_name=listing.collection_name,
                            number=listing.number,
                            attributes=attrs_dicts,
                            price=listing.price,
                            fair_value=listing.fair_value,
                        ),
                        timeout=3.5,
                    )
                    listing.visual_score = float(ai_res.get("visual_score", listing.visual_score))
                    listing.visual_tag = str(ai_res.get("visual_tag", listing.visual_tag))
                    if "is_monochrome" in ai_res:
                        listing.is_monochrome = bool(ai_res["is_monochrome"])
                    if not listing.is_monochrome and listing.harmony_label == "Монохром":
                        listing.harmony_label = None
                    elif ai_res.get("harmony_label"):
                        listing.harmony_label = str(ai_res["harmony_label"])
                    if ai_res.get("ai_vision_comment"):
                        listing.ai_vision_comment = str(ai_res["ai_vision_comment"])

                    ai_source = ai_res.get("source")
                    worth_alert = ai_res.get("worth_alert")
                except Exception as exc:
                    logger.debug(f"Sniper AI verification skipped: {exc}")
                    ai_source = "cv_pixels"
                    worth_alert = None

                if is_mono_rule and not listing.is_monochrome:
                    logger.info(
                        f"Sniper vetoed {listing.collection_name} #{listing.number} (not monochrome after CV/AI)"
                    )
                    continue

                has_strong_math_edge = (
                    (bool(_is_elite_number(listing.number)) and listing.price <= real_floor)
                    or (listing.is_monochrome and listing.visual_score >= 7.0 and listing.price <= real_floor)
                    or (listing.price <= real_floor * 0.88)
                )

                # Enforce visual quality floor ONLY when there is no strong monochrome/number/symbol/discount edge
                if listing.visual_score < 7.2 and not has_strong_math_edge:
                    logger.info(
                        f"Sniper vetoed weak visual {listing.collection_name} #{listing.number} (score={listing.visual_score})"
                    )
                    continue

                # LIVE ORDERBOOK FLOOR VERIFICATION before user rule alert
                live_floor = await _verify_live_orderbook_floor(listing)
                if live_floor <= 0 or listing.price > live_floor:
                    logger.info(
                        f"Sniper rule vetoed stale-floor {listing.collection_name} #{listing.number} "
                        f"(price={listing.price}, live_floor={live_floor})"
                    )
                    continue

                post_reasons = _collect_gem_reasons(listing, allow_monochrome_premium=is_mono_rule)
                if not post_reasons:
                    logger.info(
                        f"Sniper vetoed {listing.collection_name} #{listing.number} after CV/AI verification (no valid edge left)"
                    )
                    continue

                if ai_source in {"gemini", "openai"}:
                    if worth_alert is False and not has_strong_math_edge:
                        logger.info(
                            f"Sniper AI Vision vetoed {listing.collection_name} #{listing.number} (score={listing.visual_score}, worth_alert=False)"
                        )
                        continue
                    if listing.visual_score < 7.2 and not has_strong_math_edge:
                        logger.info(
                            f"Sniper AI Vision vetoed weak visual {listing.collection_name} #{listing.number} (score={listing.visual_score})"
                        )
                        continue

                triggered_rule_ids.add(rule_id)
                if cloud_store.is_configured:
                    await cloud_store.mark_alert_seen(dedup_key)

                # Check risk guard & execute real/dry-run Portals order if autobuy mode
                autobuy_note = ""
                if rule["mode"] == "autobuy":
                    today_spent = await db.get_today_spent_ton(user_id=rule_uid)
                    if listing.id in self._bought_ids:
                        autobuy_note = " [Автовикуп пропущено: лот вже оброблявся]"
                    elif listing.price > runtime_config.max_single_buy_ton:
                        autobuy_note = f" [Автовикуп пропущено: перевищено ліміт угоди {runtime_config.max_single_buy_ton} TON]"
                    elif today_spent + listing.price > runtime_config.daily_limit_ton:
                        autobuy_note = f" [Автовикуп пропущено: денний ліміт {runtime_config.daily_limit_ton} TON]"
                    elif listing.market.lower() != "portals":
                        autobuy_note = f" [Автовикуп підтримує Portals — для {listing.market.upper()} тисніть кнопку швидкої покупки]"
                    else:
                        self._bought_ids.add(listing.id)
                        buy_res = await portals_client.buy_nft(listing.id, listing.price)
                        if buy_res.get("ok"):
                            await db.record_trade(
                                listing.id,
                                listing.short_name,
                                listing.price,
                                runtime_config.dry_run,
                                user_id=rule_uid,
                            )
                            await db.create_portfolio_item(
                                {
                                    "tg_id": listing.tg_id,
                                    "collection_name": listing.collection_name,
                                    "short_name": listing.short_name,
                                    "number": listing.number,
                                    "photo_url": listing.photo_url,
                                    "buy_price": listing.price,
                                    "listed_price": round(max(listing.fair_value * 0.96, listing.price * 1.15), 2),
                                    "market": listing.best_sell_market,
                                    "auto_undercut_enabled": True,
                                    "undercut_mode": "notify",
                                    "min_price_guard": round(listing.price * 1.07, 2),
                                    "undercut_step": 0.05,
                                    "status": "listed",
                                },
                                user_id=rule_uid,
                            )
                            autobuy_note = f" [Автовикуп: {buy_res.get('message')} — додано в портфель]"
                        else:
                            autobuy_note = f" [Автовикуп: {buy_res.get('message')}]"

                rule_lang = await cloud_store.get_user_language(rule_uid)
                tg_html = format_telegram_alert_html(listing, rule["name"], lang=rule_lang)
                tg_sent = False
                if self._send_tg_alert:
                    try:
                        tg_sent = await self._send_tg_alert(listing, rule["name"], chat_id=rule_uid, lang=rule_lang)
                    except TypeError:
                        try:
                            tg_sent = await self._send_tg_alert(listing, rule["name"], chat_id=rule_uid)
                        except TypeError:
                            tg_sent = await self._send_tg_alert(listing, rule["name"])
                    except Exception as exc:
                        logger.warning(f"Sniper Telegram dispatch error: {exc}")

                await db.increment_rule_hits(rule["id"])
                log_entry = await db.add_alert_log(
                    alert_type="sniper",
                    rule_id=rule["id"],
                    rule_name=rule["name"],
                    listing_id=listing.id,
                    title=f"{listing.collection_name} #{listing.number} за {listing.price} TON",
                    summary=f"{listing.verdict_label} | Fair Value {listing.fair_value} TON{autobuy_note}",
                    payload=listing.model_dump(),
                    telegram_html=tg_html,
                    telegram_sent=tg_sent,
                    user_id=rule_uid,
                )
                if cloud_store.is_configured:
                    try:
                        updated_env = await db.export_user_state(rule_uid)
                        await cloud_store.save_user_state(rule_uid, updated_env)
                    except Exception:
                        pass
                await ws_manager.broadcast("sniper_alert", log_entry)
                triggered_alerts.append(log_entry)
                self._daily_alert_count += 1
                if len(triggered_alerts) >= 2 or self._daily_alert_count >= MAX_DAILY_ALERTS:
                    break

            if len(triggered_alerts) >= 2 or self._daily_alert_count >= MAX_DAILY_ALERTS:
                break

        for rid in triggered_rule_ids:
            self._last_rule_alert_ts[rid] = now_ts

        if triggered_alerts and not IS_VERCEL:
            await self._sync_with_remote_webapp(admin_uid, pushed_alerts=triggered_alerts)

        return triggered_alerts

    async def trigger_test_alert(self, user_id: str = DEFAULT_ADMIN_USER_ID) -> dict[str, Any]:
        """Pick the strongest live deal right now, log it, broadcast WS & dispatch to Telegram."""
        uid = str(user_id or DEFAULT_ADMIN_USER_ID).strip()
        listings = await analytics_engine.get_analyzed_listings(sort="discount_desc", limit=40)
        if not listings:
            raise RuntimeError("Немає активних лотів для тестового алерту")

        valid_candidates = [
            it
            for it in listings
            if it.discount_percent > 0
            and it.net_profit_ton > 0
            and it.verdict != "OVERPRICED"
            and (it.collection_floor <= 0 or it.price <= it.collection_floor * 1.02)
        ]
        gem_candidates = [it for it in valid_candidates if _collect_gem_reasons(it)]
        if gem_candidates:
            best = gem_candidates[0]
        elif valid_candidates:
            best = max(valid_candidates, key=lambda x: (x.visual_score, x.discount_percent))
        else:
            base = listings[0]
            safe_price = round(max(0.5, base.collection_floor * 0.90), 2)
            safe_fair = round(max(base.fair_value, base.collection_floor * 1.15), 2)
            safe_profit = round(safe_fair * 0.95 - safe_price, 2)
            safe_profit_pct = round((safe_profit / max(safe_price, 0.01)) * 100.0, 1)
            safe_disc = round(((safe_fair - safe_price) / max(safe_fair, 0.01)) * 100.0, 1)
            best = base.model_copy(
                update={
                    "price": safe_price,
                    "fair_value": safe_fair,
                    "discount_percent": safe_disc,
                    "net_profit_ton": safe_profit,
                    "net_profit_percent": safe_profit_pct,
                    "visual_score": max(base.visual_score, 8.2),
                    "verdict": "STRONG_BUY" if safe_profit_pct >= 20.0 else "GOOD_DEAL",
                    "verdict_label": f"Вигідна угода ({safe_profit_pct:+.0f}%)",
                }
            )
        rule_name = "Тестовий Снайпер-сигнал PRO"
        user_lang = await cloud_store.get_user_language(uid)
        tg_html = format_telegram_alert_html(best, rule_name, lang=user_lang)

        tg_sent = False
        if self._send_tg_alert:
            try:
                tg_sent = await self._send_tg_alert(best, rule_name, chat_id=uid, lang=user_lang)
            except TypeError:
                tg_sent = await self._send_tg_alert(best, rule_name)
            except Exception as exc:
                logger.warning(f"Test alert Telegram send error: {exc}")

        alert_log = await db.add_alert_log(
            alert_type="sniper_test",
            rule_name=rule_name,
            listing_id=best.id,
            title=f"Тест-сигнал: {best.collection_name} #{best.number} — {best.price} TON",
            summary=f"{best.verdict_label} | Fair Value {best.fair_value} TON | Чистий профіт {best.net_profit_ton:+.2f} TON",
            payload=best.model_dump(),
            telegram_html=tg_html,
            telegram_sent=tg_sent,
            user_id=uid,
        )
        await ws_manager.broadcast("sniper_alert", alert_log)
        msg = (
            "Тестову картку надіслано в Telegram та збережено в журналі!"
            if tg_sent
            else "Тестову картку сформовано! (Telegram не підключено — додайте токен бота і Chat ID у Налаштуваннях)"
        )
        return {
            "ok": True,
            "alert": alert_log,
            "listing": best.model_dump(),
            "sent_to_telegram": tg_sent,
            "telegram_sent": tg_sent,
            "telegram_html": tg_html,
            "html_preview": tg_html,
            "message": msg,
        }

    async def _loop(self) -> None:
        await asyncio.sleep(6)
        while self._running:
            try:
                alerts = await self.evaluate_once()
                if alerts:
                    logger.info(f"SniperEngine triggered {len(alerts)} alert(s)")
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error(f"SniperEngine loop error: {exc}")
            await asyncio.sleep(base_settings.SNIPER_POLL_INTERVAL)


sniper_engine = SniperEngine()
