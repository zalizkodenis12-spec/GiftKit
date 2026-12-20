"""Persistent Cloud KV Store (Upstash Redis / Vercel KV REST API) for 24/7 serverless state."""

from __future__ import annotations

import json
import os
from typing import Any

import httpx
from loguru import logger

from backend.config import base_settings


class CloudStore:
    """Zero-dependency REST client for Upstash Redis / Vercel KV.

    When KV_REST_API_URL + KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
    are configured in Vercel Environment Variables, user sniper rules, portfolio, offers, profile,
    market tokens, MRKT snapshots, and deduped alert keys persist 24/7 across all Vercel cold starts.
    """

    def __init__(self) -> None:
        self._client: httpx.AsyncClient | None = None

    @staticmethod
    def _credentials() -> tuple[str, str]:
        url = (
            os.environ.get("KV_REST_API_URL")
            or os.environ.get("UPSTASH_REDIS_REST_URL")
            or base_settings.KV_REST_API_URL
            or base_settings.UPSTASH_REDIS_REST_URL
            or ""
        ).strip().rstrip("/")
        token = (
            os.environ.get("KV_REST_API_TOKEN")
            or os.environ.get("UPSTASH_REDIS_REST_TOKEN")
            or base_settings.KV_REST_API_TOKEN
            or base_settings.UPSTASH_REDIS_REST_TOKEN
            or ""
        ).strip()
        return url, token

    @property
    def is_configured(self) -> bool:
        url, token = self._credentials()
        return bool(url.startswith("https://") and token)

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(timeout=httpx.Timeout(5.0, connect=2.5))
        return self._client

    async def close(self) -> None:
        if self._client and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    async def _command(self, *parts: Any) -> Any | None:
        url, token = self._credentials()
        if not url or not token:
            return None
        try:
            client = self._get_client()
            resp = await client.post(
                url,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
                json=list(parts),
            )
            if resp.status_code == 200:
                body = resp.json()
                return body.get("result") if isinstance(body, dict) else body
            logger.debug(f"CloudStore HTTP {resp.status_code}: {resp.text[:120]}")
        except Exception as exc:
            logger.debug(f"CloudStore error: {exc}")
        return None

    async def set_json(self, key: str, value: Any, ttl_seconds: int | None = None) -> bool:
        if not self.is_configured:
            return False
        raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        if ttl_seconds and ttl_seconds > 0:
            res = await self._command("SET", key, raw, "EX", int(ttl_seconds))
        else:
            res = await self._command("SET", key, raw)
        return res is not None

    async def get_json(self, key: str) -> Any | None:
        if not self.is_configured:
            return None
        raw = await self._command("GET", key)
        if not isinstance(raw, str) or not raw:
            return None
        try:
            return json.loads(raw)
        except Exception:
            return None

    async def save_user_state(self, user_id: str, envelope: dict[str, Any]) -> bool:
        uid = str(user_id or "").strip()
        if not uid or not self.is_configured:
            return False
        ok = await self.set_json(f"giftkit:user:{uid}:state", envelope)
        if ok:
            await self._command("SADD", "giftkit:active_users", uid)
        return ok

    async def load_user_state(self, user_id: str) -> dict[str, Any] | None:
        uid = str(user_id or "").strip()
        if not uid or not self.is_configured:
            return None
        val = await self.get_json(f"giftkit:user:{uid}:state")
        return val if isinstance(val, dict) else None

    async def list_active_users(self) -> list[str]:
        if not self.is_configured:
            return []
        res = await self._command("SMEMBERS", "giftkit:active_users")
        if isinstance(res, list):
            return [str(x).strip() for x in res if str(x).strip()]
        return []

    async def save_market_credentials(self, creds: dict[str, str]) -> bool:
        if not self.is_configured or not creds:
            return False
        existing = await self.get_json("giftkit:market_creds")
        merged = {**(existing if isinstance(existing, dict) else {}), **{k: v for k, v in creds.items() if v}}
        return await self.set_json("giftkit:market_creds", merged)

    async def load_market_credentials(self) -> dict[str, str]:
        val = await self.get_json("giftkit:market_creds")
        return val if isinstance(val, dict) else {}

    async def save_mrkt_snapshot(self, snapshot: dict[str, Any]) -> bool:
        if not self.is_configured or not snapshot:
            return False
        return await self.set_json("giftkit:mrkt_snapshot", snapshot, ttl_seconds=7200)

    async def load_mrkt_snapshot(self) -> dict[str, Any] | None:
        val = await self.get_json("giftkit:mrkt_snapshot")
        return val if isinstance(val, dict) else None

    async def mark_alert_seen(self, dedup_key: str, ttl_seconds: int = 86400 * 3) -> bool:
        if not self.is_configured:
            return False
        res = await self._command("SET", f"giftkit:seen:{dedup_key}", "1", "EX", int(ttl_seconds), "NX")
        return res == "OK"

    async def is_alert_seen(self, dedup_key: str) -> bool:
        if not self.is_configured:
            return False
        res = await self._command("EXISTS", f"giftkit:seen:{dedup_key}")
        return bool(res)

    # --- 24/7 User & Referral Click Analytics (Upstash Redis + Local Memory Fallback) ---
    _mem_users_all: set[str] = set()
    _mem_users_day: dict[str, set[str]] = {}
    _mem_events: dict[str, int] = {}
    _mem_ref_claimed: set[str] = set()
    _mem_ref_counts: dict[str, int] = {}
    _mem_ref_boost_until: dict[str, float] = {}
    _mem_user_lang: dict[str, str] = {}

    VALID_LANGUAGES: set[str] = {"ua", "ru", "en"}

    async def save_user_language(self, user_id: str, lang: str) -> str:
        """Persist user's UI & Telegram notification language ('ua' | 'ru' | 'en')."""
        clean_lang = str(lang or "ua").strip().lower()
        if clean_lang not in self.VALID_LANGUAGES:
            clean_lang = "ua"
        uid = str(user_id or "").strip()
        if not uid:
            return clean_lang
        self._mem_user_lang[uid] = clean_lang
        if self.is_configured:
            await self._command("SET", f"giftkit:user:lang:{uid}", clean_lang)
        return clean_lang

    async def get_user_language(self, user_id: str) -> str:
        """Return user's saved language ('ua' | 'ru' | 'en'), defaulting to 'ua'."""
        uid = str(user_id or "").strip()
        if not uid:
            return "ua"
        if self.is_configured:
            raw = await self._command("GET", f"giftkit:user:lang:{uid}")
            if isinstance(raw, str):
                clean = raw.strip().lower()
                if clean in self.VALID_LANGUAGES:
                    self._mem_user_lang[uid] = clean
                    return clean
        return self._mem_user_lang.get(uid, "ua")

    async def record_user_referral(self, referrer_id: str, new_user_id: str) -> bool:
        """Credit referrer with +1 invite and +24h instant refresh boost (once per unique new user)."""
        ref_uid = str(referrer_id or "").strip()
        new_uid = str(new_user_id or "").strip()
        if not ref_uid or not new_uid or ref_uid == new_uid:
            return False

        import time as _t
        now = _t.time()

        if self.is_configured:
            added = await self._command("SADD", "giftkit:refs:claimed", new_uid)
            if not added:
                return False
            await self._command("INCR", f"giftkit:refs:count:{ref_uid}")
            cur_raw = await self._command("GET", f"giftkit:refs:boost_until:{ref_uid}")
            cur_until = float(cur_raw) if cur_raw else 0.0
            new_until = max(cur_until, now) + 86400.0
            await self._command("SET", f"giftkit:refs:boost_until:{ref_uid}", str(int(new_until)))
            return True

        if new_uid in self._mem_ref_claimed:
            return False
        self._mem_ref_claimed.add(new_uid)
        self._mem_ref_counts[ref_uid] = self._mem_ref_counts.get(ref_uid, 0) + 1
        cur_until = self._mem_ref_boost_until.get(ref_uid, 0.0)
        self._mem_ref_boost_until[ref_uid] = max(cur_until, now) + 86400.0
        return True

    async def get_user_referral_status(self, user_id: str, is_admin: bool = False) -> dict[str, Any]:
        """Return user's personal referral link, invited count, and 24h instant refresh boost status."""
        uid = str(user_id or "").strip()
        import time as _t
        now = _t.time()
        invited_count = 0
        boost_until = 0.0

        if uid:
            if self.is_configured:
                c_raw = await self._command("GET", f"giftkit:refs:count:{uid}")
                b_raw = await self._command("GET", f"giftkit:refs:boost_until:{uid}")
                invited_count = int(c_raw or 0)
                boost_until = float(b_raw or 0.0)
            else:
                invited_count = self._mem_ref_counts.get(uid, 0)
                boost_until = self._mem_ref_boost_until.get(uid, 0.0)

        remaining = max(0, int(boost_until - now))
        active = bool(is_admin or remaining > 0)
        bot_un = (os.getenv("TG_BOT_USERNAME", "GiftKit_app") or "GiftKit_app").strip().lstrip("@") or "GiftKit_app"
        return {
            "user_id": uid,
            "ref_link": f"https://t.me/{bot_un}?start=ref_{uid}" if uid else f"https://t.me/{bot_un}",
            "invited_count": invited_count,
            "instant_refresh_active": active,
            "instant_refresh_until": int(boost_until),
            "remaining_seconds": remaining,
        }

    async def track_user_visit(self, user_id: str) -> None:
        uid = str(user_id or "").strip()
        if not uid:
            return
        import time as _t
        today = _t.strftime("%Y-%m-%d", _t.gmtime())
        self._mem_users_all.add(uid)
        self._mem_users_day.setdefault(today, set()).add(uid)
        if not self.is_configured:
            return
        await self._command("SADD", "giftkit:stats:users:all", uid)
        await self._command("SADD", f"giftkit:stats:users:day:{today}", uid)
        await self._command("EXPIRE", f"giftkit:stats:users:day:{today}", 86400 * 14)

    async def track_event(self, event_name: str) -> None:
        ev = str(event_name or "").strip().lower()
        if not ev:
            return
        import time as _t
        today = _t.strftime("%Y-%m-%d", _t.gmtime())
        k = f"{ev}:{today}"
        self._mem_events[k] = self._mem_events.get(k, 0) + 1
        if not self.is_configured:
            return
        await self._command("INCR", f"giftkit:stats:ev:{k}")
        await self._command("EXPIRE", f"giftkit:stats:ev:{k}", 86400 * 14)

    async def get_admin_stats(self) -> dict[str, Any]:
        import time as _t
        now = _t.time()
        today = _t.strftime("%Y-%m-%d", _t.gmtime(now))
        yesterday = _t.strftime("%Y-%m-%d", _t.gmtime(now - 86400))
        last_7_days = [_t.strftime("%Y-%m-%d", _t.gmtime(now - i * 86400)) for i in range(7)]
        markets = ["portals", "tonnel", "mrkt", "getgems", "fragment"]

        if self.is_configured:
            total_users = int(await self._command("SCARD", "giftkit:stats:users:all") or 0)
            dau_today = int(await self._command("SCARD", f"giftkit:stats:users:day:{today}") or 0)
            dau_yesterday = int(await self._command("SCARD", f"giftkit:stats:users:day:{yesterday}") or 0)
            wau_keys = [f"giftkit:stats:users:day:{d}" for d in last_7_days]
            wau_res = await self._command("SUNION", *wau_keys)
            wau_7d = len(wau_res) if isinstance(wau_res, list) else dau_today
            xray_today = int(await self._command("GET", f"giftkit:stats:ev:xray:{today}") or 0)
            scanner_today = int(await self._command("GET", f"giftkit:stats:ev:scanner:{today}") or 0)
            clicks_today: dict[str, int] = {}
            for m in markets:
                clicks_today[m] = int(await self._command("GET", f"giftkit:stats:ev:click_{m}:{today}") or 0)
        else:
            total_users = len(self._mem_users_all)
            dau_today = len(self._mem_users_day.get(today, set()))
            dau_yesterday = len(self._mem_users_day.get(yesterday, set()))
            wau_set: set[str] = set()
            for d in last_7_days:
                wau_set.update(self._mem_users_day.get(d, set()))
            wau_7d = len(wau_set)
            xray_today = self._mem_events.get(f"xray:{today}", 0)
            scanner_today = self._mem_events.get(f"scanner:{today}", 0)
            clicks_today = {m: self._mem_events.get(f"click_{m}:{today}", 0) for m in markets}

        return {
            "date": today,
            "total_users": total_users,
            "dau_today": dau_today,
            "dau_yesterday": dau_yesterday,
            "wau_7d": wau_7d,
            "xray_today": xray_today,
            "scanner_today": scanner_today,
            "market_clicks_today": clicks_today,
            "total_clicks_today": sum(clicks_today.values()),
        }


cloud_store = CloudStore()
