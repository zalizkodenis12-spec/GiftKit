"""Rate-limited, cached async client for GiftSniper API v1 (https://giftsniper.com/api/v1)."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx
from loguru import logger

from backend.config import runtime_config

GIFTSNIPER_BASE = "https://giftsniper.com/api/v1"

# Map GiftKit short_name aliases to GiftSniper collection slugs where they differ
_SLUG_ALIASES: dict[str, str] = {
    "plushpepe": "pepe",
    "durovscap": "durovscap",
    "bdaycandle": "bdaycandle",
}


class GiftSniperClient:
    """Async throttled client (<=1 req/sec on free plan) with generous TTL caching."""

    def __init__(self) -> None:
        self._client: httpx.AsyncClient | None = None
        self._lock = asyncio.Lock()
        self._last_req_ts: float = 0.0
        self._min_interval: float = 1.15
        self._cache: dict[str, tuple[Any, float]] = {}
        self._slug_by_name: dict[str, str] = {}
        self.last_live_ok: bool = False
        self.last_error: str = ""

    def is_configured(self) -> bool:
        return bool(runtime_config.giftsniper_api_key)

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                base_url=GIFTSNIPER_BASE,
                timeout=httpx.Timeout(10.0, connect=4.5),
                headers={
                    "Accept": "application/json",
                    "User-Agent": "GiftKit/2.0",
                },
            )
        return self._client

    async def close(self) -> None:
        if self._client and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    def _cache_get(self, key: str, allow_stale: bool = False) -> Any | None:
        entry = self._cache.get(key)
        if not entry:
            return None
        val, exp = entry
        if allow_stale or time.monotonic() < exp:
            return val
        return None

    def _cache_set(self, key: str, val: Any, ttl: float) -> None:
        self._cache[key] = (val, time.monotonic() + ttl)

    async def _get(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any] | None:
        api_key = runtime_config.giftsniper_api_key
        if not api_key:
            return None
        if time.monotonic() < getattr(self, "_rate_limited_until", 0.0):
            return None

        async with self._lock:
            if time.monotonic() < getattr(self, "_rate_limited_until", 0.0):
                return None
            now = time.monotonic()
            wait = self._min_interval - (now - self._last_req_ts)
            if wait > 0:
                await asyncio.sleep(wait)
            self._last_req_ts = time.monotonic()

            try:
                client = self._get_client()
                resp = await client.get(path, params=params, headers={"x-api-key": api_key})
                if resp.status_code == 200:
                    data = resp.json()
                    if isinstance(data, dict) and data.get("ok"):
                        self.last_live_ok = True
                        self.last_error = ""
                        return data
                if resp.status_code == 429:
                    self._rate_limited_until = time.monotonic() + 180.0
                self.last_error = f"HTTP {resp.status_code}"
                logger.debug(f"GiftSniper {path} returned HTTP {resp.status_code}")
            except Exception as exc:
                self.last_error = str(exc)
                logger.debug(f"GiftSniper {path} error: {exc}")
        return None

    async def get_collections(self, force_refresh: bool = False) -> list[dict[str, Any]]:
        """GET /collections (cached 180s)."""
        cache_key = "gs:collections"
        if not force_refresh:
            cached = self._cache_get(cache_key)
            if cached is not None:
                return cached

        data = await self._get("/collections")
        if data and isinstance(data.get("collections"), list):
            cols = data["collections"]
            for c in cols:
                slug = str(c.get("coll") or "").strip().lower()
                name = str(c.get("name") or "").strip().lower().replace(" ", "").replace("-", "").replace("'", "")
                if slug:
                    self._slug_by_name[slug] = slug
                    if name:
                        self._slug_by_name[name] = slug
            self._cache_set(cache_key, cols, ttl=180.0)
            return cols

        stale = self._cache_get(cache_key, allow_stale=True)
        return stale if isinstance(stale, list) else []

    async def resolve_slug(self, short_name: str) -> str:
        clean = (short_name or "").strip().lower().replace(" ", "").replace("-", "").replace("'", "")
        if not clean:
            return ""
        if clean in _SLUG_ALIASES:
            return _SLUG_ALIASES[clean]
        if not self._slug_by_name and self.is_configured():
            await self.get_collections()
        return self._slug_by_name.get(clean, clean)

    async def get_floors(self, short_name: str, force_refresh: bool = False) -> dict[str, Any] | None:
        """GET /floors?coll=... (cached 120s)."""
        slug = await self.resolve_slug(short_name)
        if not slug:
            return None
        cache_key = f"gs:floors:{slug}"
        if not force_refresh:
            cached = self._cache_get(cache_key)
            if cached is not None:
                return cached

        data = await self._get("/floors", params={"coll": slug})
        if data:
            self._cache_set(cache_key, data, ttl=120.0)
            return data
        return self._cache_get(cache_key, allow_stale=True)

    async def get_lots(
        self, short_name: str, limit: int = 50, force_refresh: bool = False
    ) -> list[dict[str, Any]]:
        """GET /lots?coll=...&limit=... (cached 60s)."""
        slug = await self.resolve_slug(short_name)
        if not slug:
            return []
        cache_key = f"gs:lots:{slug}:{limit}"
        if not force_refresh:
            cached = self._cache_get(cache_key)
            if cached is not None:
                return cached

        data = await self._get("/lots", params={"coll": slug, "limit": min(max(limit, 1), 100)})
        if data and isinstance(data.get("lots"), list):
            lots = data["lots"]
            self._cache_set(cache_key, lots, ttl=60.0)
            return lots
        stale = self._cache_get(cache_key, allow_stale=True)
        return stale if isinstance(stale, list) else []

    async def get_sales(
        self, short_name: str, limit: int = 120, force_refresh: bool = False
    ) -> list[dict[str, Any]]:
        """GET /sales?coll=...&limit=... (cached 90s)."""
        slug = await self.resolve_slug(short_name)
        if not slug:
            return []
        cache_key = f"gs:sales:{slug}:{limit}"
        if not force_refresh:
            cached = self._cache_get(cache_key)
            if cached is not None:
                return cached

        data = await self._get("/sales", params={"coll": slug, "limit": min(max(limit, 1), 200)})
        if data and isinstance(data.get("sales"), list):
            sales = data["sales"]
            self._cache_set(cache_key, sales, ttl=90.0)
            return sales
        stale = self._cache_get(cache_key, allow_stale=True)
        return stale if isinstance(stale, list) else []

    async def get_crafts(self, short_name: str, force_refresh: bool = False) -> dict[str, Any] | None:
        """GET /crafts?coll=... (cached 180s)."""
        slug = await self.resolve_slug(short_name)
        if not slug:
            return None
        cache_key = f"gs:crafts:{slug}"
        if not force_refresh:
            cached = self._cache_get(cache_key)
            if cached is not None:
                return cached

        data = await self._get("/crafts", params={"coll": slug})
        if data:
            self._cache_set(cache_key, data, ttl=180.0)
            return data
        return self._cache_get(cache_key, allow_stale=True)


giftsniper_client = GiftSniperClient()
