"""FastAPI entrypoint for TON Gift Terminal Pro."""

from __future__ import annotations

import asyncio
import base64
import html as html_lib
import json
import os
import re
import sys
import types
import urllib.parse
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

# Support BOTH local launch (`uvicorn backend.main:app` from repo root)
# AND Vercel Services (`root: "backend/"`, `entrypoint: "main:app"` where files live in /var/task/).
_BACKEND_DIR = Path(__file__).resolve().parent
if _BACKEND_DIR.name == "backend":
    _PROJECT_ROOT = str(_BACKEND_DIR.parent)
    if _PROJECT_ROOT not in sys.path:
        sys.path.insert(0, _PROJECT_ROOT)
else:
    if str(_BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(_BACKEND_DIR))
    if "backend" not in sys.modules:
        _pkg = types.ModuleType("backend")
        _pkg.__path__ = [str(_BACKEND_DIR)]
        _pkg.__package__ = "backend"
        sys.modules["backend"] = _pkg

from fastapi import Body, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from loguru import logger

from backend.config import IS_VERCEL, SECRET_KEYS, base_settings, runtime_config
from backend.database import db, utc_now_iso
from backend.models import (
    OfferOutbidRequest,
    PortfolioCreate,
    PortfolioUpdate,
    SettingsUpdate,
    SimulateCompetitorRequest,
    SniperRuleCreate,
    SniperRuleUpdate,
    TradeExecuteRequest,
    UserOfferCreate,
    VisionScoreRequest,
)
from backend.services import auth_service
from backend.services.analytics_engine import analytics_engine
from backend.services.auth_service import DEFAULT_ADMIN_USER_ID
from backend.services.cloud_store import cloud_store
from backend.services.getgems_client import getgems_client
from backend.services.mrkt_client import mrkt_client
from backend.services.mtproto_auth import mtproto_auth
from backend.services.multi_market import multi_market
from backend.services.portals_client import gift_photo_url, portals_client
from backend.services.sniper_engine import sniper_engine
from backend.services.telegram_bot import telegram_bot_service
from backend.services.tonnel_client import tonnel_client
from backend.services.trend_tracker import trend_tracker
from backend.services.undercut_engine import undercut_engine
from backend.services.visual_analyzer import visual_analyzer
from backend.services.ws_manager import ws_manager


async def _snapshot_loop() -> None:
    """Periodic background task capturing real floor snapshots for charts."""
    await asyncio.sleep(8)
    while True:
        try:
            count = await analytics_engine.capture_price_snapshots()
            logger.debug(f"Captured {count} live price snapshots")
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.warning(f"Snapshot loop error: {exc}")
        await asyncio.sleep(base_settings.SNAPSHOT_INTERVAL)


async def _push_market_credentials_to_vercel() -> None:
    """Securely sync live MRKT/Tonnel initData & live MRKT snapshot from local PC to Vercel."""
    if IS_VERCEL:
        return
    webapp_url = (runtime_config.webapp_url or "").strip().rstrip("/")
    if not webapp_url.startswith("https://") or "t.me" in webapp_url:
        return
    mrkt_d = (runtime_config.mrkt_init_data or "").strip()
    tonnel_d = (runtime_config.tonnel_init_data or "").strip()
    if not mrkt_d and not tonnel_d:
        return
    try:
        import httpx

        sig = auth_service.get_bot_sync_signature()
        if not sig:
            return

        # Relay live MRKT collections (135 floors) + up to 120 live listings directly from local PC
        mrkt_snapshot: dict[str, Any] | None = None
        if mrkt_d:
            try:
                m_cols = await mrkt_client.get_collections()
                m_p0, _ = await mrkt_client.search_nfts(count=50, sort="price_asc", page=0)
                m_p1, _ = await mrkt_client.search_nfts(count=50, sort="price_asc", page=1)
                m_new, _ = await mrkt_client.search_nfts(count=40, sort="newest", page=0)
                seen_m: set[str] = set()
                combined_m: list[dict[str, Any]] = []
                for it in (m_p0 or []) + (m_p1 or []) + (m_new or []):
                    mid = str(it.get("id") or "")
                    if mid and mid not in seen_m:
                        seen_m.add(mid)
                        combined_m.append(it)
                if m_cols or combined_m:
                    mrkt_snapshot = {
                        "collections": m_cols,
                        "listings": combined_m,
                    }
            except Exception as exc:
                logger.debug(f"MRKT snapshot build skipped: {exc}")

        payload: dict[str, Any] = {
            "user_id": runtime_config.tg_admin_chat_id or DEFAULT_ADMIN_USER_ID,
            "market_credentials": {
                "mrkt_init_data": mrkt_d,
                "tonnel_init_data": tonnel_d,
            },
        }
        if mrkt_snapshot:
            payload["mrkt_snapshot"] = mrkt_snapshot

        async with httpx.AsyncClient(timeout=httpx.Timeout(12.0, connect=4.0)) as client:
            resp = await client.post(
                f"{webapp_url}/api/internal/bot-sync",
                headers={"X-Bot-Sync-Signature": sig},
                json=payload,
            )
            if resp.status_code == 200:
                logger.debug(
                    f"Synced live MRKT ({len((mrkt_snapshot or {}).get('listings') or [])} lots) & Tonnel credentials to Vercel."
                )
    except Exception as exc:
        logger.debug(f"Vercel market credentials sync skipped: {exc}")


async def _mtproto_sync_loop() -> None:
    """Background loop: refreshes MRKT & Tonnel initData via Telethon every 30 min and syncs to Vercel every 45s."""
    await asyncio.sleep(3)
    last_mtproto_refresh = 0.0
    while True:
        try:
            now = asyncio.get_running_loop().time()
            if mtproto_auth.is_authorized and (now - last_mtproto_refresh >= 1800.0):
                await mtproto_auth.refresh_all_init_data()
                last_mtproto_refresh = now
            await _push_market_credentials_to_vercel()
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.debug(f"MTProto sync loop skipped: {exc}")
        await asyncio.sleep(45)


async def _warmup_cache() -> None:
    """Warm Portals/Getgems/MRKT & 24h Trend caches immediately at boot so first Mini App load is instant."""
    try:
        await asyncio.gather(
            analytics_engine.get_collections_summary(limit=100),
            analytics_engine.get_analyzed_listings(limit=40),
            trend_tracker.get_trends(),
            return_exceptions=True,
        )
        logger.info("GiftKit live market & trends cache warmed up")
    except Exception as exc:
        logger.debug(f"Warmup skipped: {exc}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize DB, wire engines & Telegram bot, start background loops (skipped on Vercel)."""
    await db.init()

    sniper_engine.register_telegram_sender(telegram_bot_service.send_sniper_alert)
    sniper_engine.register_arbitrage_sender(telegram_bot_service.send_arbitrage_alert)
    undercut_engine.register_telegram_sender(telegram_bot_service.send_undercut_alert)

    snapshot_task: asyncio.Task[None] | None = None
    warmup_task: asyncio.Task[None] | None = None
    mtproto_sync_task: asyncio.Task[None] | None = None

    if IS_VERCEL:
        logger.info("GiftKit backend started in Vercel Serverless mode (background loops & polling skipped)")
    else:
        await mtproto_auth.startup()
        await telegram_bot_service.start()
        sniper_engine.start()
        undercut_engine.start()
        snapshot_task = asyncio.create_task(_snapshot_loop(), name="price_snapshot_loop")
        mtproto_sync_task = asyncio.create_task(_mtproto_sync_loop(), name="mtproto_sync_loop")
        warmup_task = asyncio.create_task(_warmup_cache(), name="cache_warmup")
        logger.info("GiftKit backend started successfully")

    try:
        yield
    finally:
        if warmup_task is not None:
            warmup_task.cancel()
        if mtproto_sync_task is not None:
            mtproto_sync_task.cancel()
            try:
                await mtproto_sync_task
            except asyncio.CancelledError:
                pass
        if snapshot_task is not None:
            snapshot_task.cancel()
            try:
                await snapshot_task
            except asyncio.CancelledError:
                pass
        if not IS_VERCEL:
            await sniper_engine.stop()
            await undercut_engine.stop()
        await mtproto_auth.shutdown()
        await telegram_bot_service.stop()
        await visual_analyzer.close()
        await portals_client.close()
        await mrkt_client.close()
        await tonnel_client.close()
        await getgems_client.close()
        await multi_market.close()
        await cloud_store.close()
        await db.close()
        logger.info("GiftKit backend stopped cleanly")


app = FastAPI(
    title="GiftKit API",
    version="1.2.0",
    lifespan=lifespan,
)

_cloud_boot_hydrated = False


@app.middleware("http")
async def _ensure_db_middleware(request: Request, call_next):
    global _cloud_boot_hydrated
    await db.ensure_initialized()
    if IS_VERCEL and not _cloud_boot_hydrated and cloud_store.is_configured:
        _cloud_boot_hydrated = True
        try:
            creds = await cloud_store.load_market_credentials()
            if creds:
                runtime_config.apply_overrides(creds)
            snap = await cloud_store.load_mrkt_snapshot()
            if isinstance(snap, dict):
                mrkt_client.ingest_pushed_snapshot(
                    collections=snap.get("collections") if isinstance(snap.get("collections"), dict) else None,
                    listings=snap.get("listings") if isinstance(snap.get("listings"), list) else None,
                )
        except Exception as exc:
            logger.debug(f"Vercel cold-start CloudStore hydrate skipped: {exc}")
    return await call_next(request)


app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ==============================================================================
# 0. AUTHENTICATION & CROSS-DEVICE STATE HYDRATION
# ==============================================================================


def _decode_state_header(raw_header: str) -> dict[str, Any] | None:
    """Decode X-GiftKit-State header supporting raw JSON, URL-encoded JSON, or base64 JSON."""
    text = (raw_header or "").strip()
    if not text:
        return None
    # 1. Raw JSON
    if text.startswith("{"):
        try:
            obj = json.loads(text)
            return obj if isinstance(obj, dict) else None
        except Exception:
            pass
    # 2. URL-encoded JSON
    if "%7B" in text or "%22" in text:
        try:
            unquoted = urllib.parse.unquote(text)
            obj = json.loads(unquoted)
            return obj if isinstance(obj, dict) else None
        except Exception:
            pass
    # 3. Base64 / Base64URL JSON
    try:
        padded = text + "=" * ((4 - len(text) % 4) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
        obj = json.loads(decoded)
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def _public_user_fields(user: dict[str, Any]) -> dict[str, Any]:
    return {
        "tg_user_id": str(user.get("tg_user_id") or DEFAULT_ADMIN_USER_ID),
        "username": str(user.get("username") or ""),
        "first_name": str(user.get("first_name") or ""),
        "last_name": str(user.get("last_name") or ""),
        "photo_url": str(user.get("photo_url") or ""),
    }


async def get_request_user(request: Request) -> dict[str, Any]:
    """Authenticate request via Bearer token, X-Telegram-Init-Data, or X-GiftKit-Auth & hydrate state."""
    verified_user: dict[str, Any] | None = None

    auth_header = (request.headers.get("Authorization") or "").strip()
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        verified_user = auth_service.verify_signed_token(token)

    if verified_user is None:
        gk_auth = (request.headers.get("X-GiftKit-Auth") or "").strip()
        if gk_auth:
            verified_user = auth_service.verify_signed_token(gk_auth)

    if verified_user is None:
        init_data_hdr = (request.headers.get("X-Telegram-Init-Data") or "").strip()
        if init_data_hdr:
            verified_user = auth_service.verify_telegram_init_data(init_data_hdr)

    if verified_user is None:
        q_auth = (request.query_params.get("tg_auth") or "").strip()
        if q_auth:
            verified_user = auth_service.verify_signed_token(q_auth)

    state_header_raw = (request.headers.get("X-GiftKit-State") or "").strip()
    parsed_state_env = _decode_state_header(state_header_raw) if state_header_raw else None

    if verified_user is None and isinstance(parsed_state_env, dict):
        env_uid = str(parsed_state_env.get("user_id") or "").strip()
        if env_uid and auth_service.verify_state_envelope(env_uid, parsed_state_env):
            existing_u = await db.get_user(env_uid)
            verified_user = existing_u or {"tg_user_id": env_uid}

    if verified_user is not None:
        user = await db.upsert_user(verified_user)
        authenticated = True
    else:
        default_id = (
            runtime_config.tg_admin_chat_id.strip()
            or base_settings.TG_ADMIN_CHAT_ID.strip()
            or DEFAULT_ADMIN_USER_ID
        )
        user = await db.get_user(default_id)
        if not user:
            user = await telegram_bot_service.resolve_chat_profile(default_id)
        authenticated = False

    if cloud_store.is_configured:
        try:
            cloud_env = await cloud_store.load_user_state(user["tg_user_id"])
            if isinstance(cloud_env, dict):
                await db.import_user_state(user["tg_user_id"], cloud_env)
        except Exception as exc:
            logger.debug(f"CloudStore user hydrate skipped: {exc}")

    if isinstance(parsed_state_env, dict):
        try:
            imported = await db.import_user_state(user["tg_user_id"], parsed_state_env)
            if imported:
                refreshed = await db.get_user(user["tg_user_id"])
                if refreshed:
                    user = refreshed
                if cloud_store.is_configured:
                    await cloud_store.save_user_state(user["tg_user_id"], parsed_state_env)
        except Exception as exc:
            logger.debug(f"X-GiftKit-State import skipped: {exc}")

    return {
        **user,
        "authenticated": authenticated,
    }


@app.post("/api/auth/session")
async def post_auth_session(
    request: Request,
    body: dict[str, Any] | None = Body(default=None),
) -> dict[str, Any]:
    """Authenticate Telegram Mini App / Bot deep-link / Bearer token and synchronize state envelope."""
    payload = body or {}
    init_data = str(payload.get("init_data") or "").strip()
    tg_auth = str(payload.get("tg_auth") or "").strip()
    incoming_envelope = payload.get("state_envelope")

    verified_user: dict[str, Any] | None = None

    if init_data:
        verified_user = auth_service.verify_telegram_init_data(init_data)
        if verified_user is None:
            raise HTTPException(status_code=401, detail="Недійсний підпис Telegram initData")
    elif tg_auth:
        verified_user = auth_service.verify_signed_token(tg_auth)
        if verified_user is None:
            raise HTTPException(status_code=401, detail="Недійсний токен авторизації tg_auth")
    else:
        # Check request headers
        auth_header = (request.headers.get("Authorization") or "").strip()
        if auth_header.lower().startswith("bearer "):
            verified_user = auth_service.verify_signed_token(auth_header[7:].strip())
        if verified_user is None:
            gk_auth = (request.headers.get("X-GiftKit-Auth") or "").strip()
            if gk_auth:
                verified_user = auth_service.verify_signed_token(gk_auth)
        if verified_user is None:
            init_hdr = (request.headers.get("X-Telegram-Init-Data") or "").strip()
            if init_hdr:
                verified_user = auth_service.verify_telegram_init_data(init_hdr)

    if verified_user is None and isinstance(incoming_envelope, dict):
        env_uid = str(incoming_envelope.get("user_id") or "").strip()
        if env_uid and auth_service.verify_state_envelope(env_uid, incoming_envelope):
            verified_user = (await db.get_user(env_uid)) or {"tg_user_id": env_uid}

    if verified_user is not None:
        user = await db.upsert_user(verified_user)
    else:
        default_id = (
            runtime_config.tg_admin_chat_id.strip()
            or base_settings.TG_ADMIN_CHAT_ID.strip()
            or DEFAULT_ADMIN_USER_ID
        )
        user = await telegram_bot_service.resolve_chat_profile(default_id)

    uid = user["tg_user_id"]

    # Hydrate from header or body state_envelope if newer
    state_header_raw = (request.headers.get("X-GiftKit-State") or "").strip()
    header_env = _decode_state_header(state_header_raw) if state_header_raw else None
    if isinstance(header_env, dict):
        await db.import_user_state(uid, header_env)
    if isinstance(incoming_envelope, dict):
        await db.import_user_state(uid, incoming_envelope)

    refreshed_user = await db.get_user(uid)
    if refreshed_user:
        user = refreshed_user

    session_token = auth_service.create_signed_token(user)
    state_envelope = await db.export_user_state(uid)

    return {
        "ok": True,
        "authenticated": True,
        "user": _public_user_fields(user),
        "session_token": session_token,
        "state_envelope": state_envelope,
    }


@app.get("/api/user/language")
async def get_user_language(request: Request) -> dict[str, Any]:
    """Return user's saved UI & Telegram notification language ('ua' | 'ru' | 'en')."""
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    lang = await cloud_store.get_user_language(uid)
    return {"ok": True, "user_id": uid, "lang": lang}


@app.post("/api/user/language")
async def post_user_language(
    request: Request,
    body: dict[str, Any] = Body(...),
) -> dict[str, Any]:
    """Save user's preferred UI & Telegram notification language ('ua' | 'ru' | 'en')."""
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    raw_lang = str((body or {}).get("lang") or "").strip().lower()
    if raw_lang not in cloud_store.VALID_LANGUAGES:
        raise HTTPException(
            status_code=400,
            detail="Непідтримувана мова. Доступні варіанти: ua, ru, en",
        )
    saved = await cloud_store.save_user_language(uid, raw_lang)
    return {"ok": True, "user_id": uid, "lang": saved}


@app.get("/g/{short_name}/{number}", response_class=HTMLResponse)
async def get_opengraph_gift_share(short_name: str, number: int) -> HTMLResponse:
    """OpenGraph NFT share page with exact Fragment NFT photo and instant GiftKit deep-launch."""
    clean_short = re.sub(r"[^A-Za-z0-9]", "", (short_name or "").strip()).lower()
    if not clean_short or number <= 0:
        raise HTTPException(status_code=400, detail="Некоректний ідентифікатор подарунка")

    photo_url = gift_photo_url(clean_short, number)
    col_name = clean_short.title()
    floor_str = "—"
    try:
        cols = await analytics_engine.get_collections_summary(limit=250)
        matched = next((c for c in cols if c.short_name == clean_short), None)
        if matched:
            col_name = matched.name or col_name
            if matched.floor_price and matched.floor_price > 0:
                floor_str = f"{matched.floor_price:.2f}"
    except Exception as exc:
        logger.debug(f"OG share metadata lookup skipped for {clean_short}: {exc}")

    og_title = f"{col_name} #{number} · GiftKit"
    og_desc = f"Floor: {floor_str} TON · Fair Value, Monochrome & 1:1 Twins in GiftKit"
    gift_slug = f"{clean_short}_{number}"
    bot_username = (os.getenv("TG_BOT_USERNAME", "GiftKit_app") or "GiftKit_app").strip().lstrip("@") or "GiftKit_app"
    tg_miniapp_url = f"https://t.me/{bot_username}?startapp=gift_{urllib.parse.quote(gift_slug)}"
    web_fallback_url = f"/?gift={urllib.parse.quote(gift_slug)}"

    esc_title = html_lib.escape(og_title, quote=True)
    esc_desc = html_lib.escape(og_desc, quote=True)
    esc_photo = html_lib.escape(photo_url, quote=True)
    esc_tg_url = html_lib.escape(tg_miniapp_url, quote=True)
    esc_web_url = html_lib.escape(web_fallback_url, quote=True)
    js_tg_url = json.dumps(tg_miniapp_url)

    page_html = f"""<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{esc_title}</title>
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="GiftKit" />
  <meta property="og:title" content="{esc_title}" />
  <meta property="og:description" content="{esc_desc}" />
  <meta property="og:image" content="{esc_photo}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="{esc_title}" />
  <meta name="twitter:description" content="{esc_desc}" />
  <meta name="twitter:image" content="{esc_photo}" />
  <meta http-equiv="refresh" content="0;url={esc_tg_url}" />
  <script>window.location.replace({js_tg_url});</script>
</head>
<body style="background:#F4F7FB;color:#0B1120;font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
  <div style="text-align:center;padding:28px 24px;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:20px;max-width:340px;width:90%;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
    <img src="{esc_photo}" alt="{esc_title}" style="width:120px;height:120px;border-radius:16px;object-fit:cover;margin-bottom:14px;" />
    <p style="margin:0 0 16px;font-size:16px;font-weight:700;color:#0B1120;">{esc_title}</p>
    <a href="{esc_tg_url}" style="display:block;background:#0098EA;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;padding:12px 16px;border-radius:12px;margin-bottom:10px;">Open in Telegram · GiftKit</a>
    <a href="{esc_web_url}" style="display:inline-block;color:#64748B;text-decoration:none;font-size:12px;font-weight:500;">Open Web Version</a>
  </div>
</body>
</html>"""
    return HTMLResponse(content=page_html, status_code=200)


@app.get("/api/auth/me")
async def get_auth_me(request: Request) -> dict[str, Any]:
    """Return current authenticated user profile and signed state envelope."""
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    state_envelope = await db.export_user_state(uid)
    return {
        "ok": True,
        "authenticated": bool(user.get("authenticated")),
        "user": _public_user_fields(user),
        "state_envelope": state_envelope,
    }


@app.patch("/api/auth/profile")
async def patch_auth_profile(
    request: Request,
    body: dict[str, Any] = Body(...),
) -> dict[str, Any]:
    """Update authenticated user's display name, username, and avatar (URL or data:image base64)."""
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    updated = await db.update_user_profile(uid, body)
    new_token = auth_service.create_signed_token(updated)
    envelope = await db.export_user_state(uid)
    return {
        "ok": True,
        "user": _public_user_fields(updated),
        "session_token": new_token,
        "state_envelope": envelope,
    }


@app.post("/api/auth/login-code")
async def post_auth_login_code() -> dict[str, Any]:
    """Generate a one-time nonce and @GiftKit_bot deep-link for 1-click browser/PWA login."""
    nonce = auth_service.create_login_nonce()
    bot_username = (telegram_bot_service.bot_username or os.getenv("TG_BOT_USERNAME", "GiftKit_app") or "GiftKit_app").strip().lstrip("@") or "GiftKit_app"
    return {
        "ok": True,
        "nonce": nonce,
        "bot_username": bot_username,
        "bot_login_url": f"https://t.me/{bot_username}?start=login_{nonce}",
    }


@app.get("/api/auth/poll-login")
async def get_auth_poll_login(nonce: str = Query(..., min_length=4)) -> dict[str, Any]:
    """Poll login nonce status; returns session_token, user, and state_envelope once approved in @GiftKit_bot."""
    approved_user = auth_service.poll_login_nonce(nonce)
    if not approved_user:
        return {"ok": True, "ready": False}

    user = await db.upsert_user(approved_user)
    uid = user["tg_user_id"]
    session_token = auth_service.create_signed_token(user)
    state_envelope = await db.export_user_state(uid)
    return {
        "ok": True,
        "ready": True,
        "authenticated": True,
        "session_token": session_token,
        "user": _public_user_fields(user),
        "state_envelope": state_envelope,
    }


@app.get("/api/auth/avatar/{tg_user_id}")
async def get_user_avatar(tg_user_id: str) -> Response:
    """Resolve user's Telegram avatar without exposing TG_BOT_TOKEN."""
    user = await db.get_user(tg_user_id)
    if user and user.get("username"):
        return RedirectResponse(f"https://t.me/i/userpic/320/{user['username']}.jpg")
    return Response(status_code=204)


@app.get("/api/internal/bot-sync")
async def get_internal_bot_sync(
    request: Request,
    user_id: str = Query(default=DEFAULT_ADMIN_USER_ID),
) -> dict[str, Any]:
    """Internal endpoint for local @GiftKit_bot process to pull latest user rules from Vercel."""
    sig = (request.headers.get("X-Bot-Sync-Signature") or "").strip()
    if not auth_service.verify_bot_sync_signature(sig):
        raise HTTPException(status_code=403, detail="Forbidden")
    uid = str(user_id or DEFAULT_ADMIN_USER_ID).strip()
    return {
        "ok": True,
        "user_id": uid,
        "state_envelope": await db.export_user_state(uid),
        "rules": await db.list_sniper_rules(user_id=uid),
    }


@app.post("/api/internal/bot-sync")
async def post_internal_bot_sync(
    request: Request,
    body: dict[str, Any] = Body(...),
) -> dict[str, Any]:
    """Internal endpoint for local @GiftKit_bot process to push state & triggered alerts to Vercel."""
    sig = (request.headers.get("X-Bot-Sync-Signature") or "").strip()
    if not auth_service.verify_bot_sync_signature(sig):
        raise HTTPException(status_code=403, detail="Forbidden")

    uid = str(body.get("user_id") or DEFAULT_ADMIN_USER_ID).strip()
    envelope = body.get("state_envelope")
    if isinstance(envelope, dict):
        await db.import_user_state(uid, envelope)

    m_creds = body.get("market_credentials")
    if isinstance(m_creds, dict):
        cred_updates: dict[str, str] = {}
        new_mrkt = str(m_creds.get("mrkt_init_data") or "").strip()
        new_tonnel = str(m_creds.get("tonnel_init_data") or "").strip()
        if new_mrkt and new_mrkt != runtime_config.mrkt_init_data:
            cred_updates["mrkt_init_data"] = new_mrkt
        if new_tonnel and new_tonnel != runtime_config.tonnel_init_data:
            cred_updates["tonnel_init_data"] = new_tonnel
        if cred_updates:
            await db.save_settings(cred_updates)
            if cloud_store.is_configured:
                await cloud_store.save_market_credentials(cred_updates)
            analytics_engine.clear_caches()
            logger.info(f"Updated live market credentials via bot-sync: {list(cred_updates.keys())}")

    m_snap = body.get("mrkt_snapshot")
    if isinstance(m_snap, dict):
        mrkt_client.ingest_pushed_snapshot(
            collections=m_snap.get("collections") if isinstance(m_snap.get("collections"), dict) else None,
            listings=m_snap.get("listings") if isinstance(m_snap.get("listings"), list) else None,
        )
        if cloud_store.is_configured:
            await cloud_store.save_mrkt_snapshot(m_snap)
        analytics_engine._listings_cache = None

    alerts = body.get("alerts")
    if isinstance(alerts, list):
        existing = await db.list_alert_logs(limit=30, user_id=uid)
        existing_keys = {(a.get("listing_id"), a.get("rule_id")) for a in existing}
        for al in alerts:
            if not isinstance(al, dict):
                continue
            key = (al.get("listing_id"), al.get("rule_id"))
            if key in existing_keys:
                continue
            await db.add_alert_log(
                alert_type=str(al.get("alert_type") or "sniper"),
                rule_id=al.get("rule_id"),
                rule_name=str(al.get("rule_name") or ""),
                listing_id=str(al.get("listing_id") or ""),
                title=str(al.get("title") or "Снайпер-сигнал"),
                summary=str(al.get("summary") or ""),
                payload=al.get("payload") if isinstance(al.get("payload"), dict) else {},
                telegram_html=str(al.get("telegram_html") or ""),
                telegram_sent=bool(al.get("telegram_sent", True)),
                user_id=uid,
            )

    return {
        "ok": True,
        "user_id": uid,
        "state_envelope": await db.export_user_state(uid),
    }


# ==============================================================================
# 1. SYSTEM & OVERVIEW
# ==============================================================================


@app.get("/api/health")
async def get_health() -> dict[str, Any]:
    return {
        "status": "ok",
        "vercel": IS_VERCEL,
        "live_markets": multi_market.get_live_markets(),
        "bot_connected": telegram_bot_service.is_connected or bool(runtime_config.tg_bot_token),
        "cloud_store": cloud_store.is_configured,
        "timestamp": utc_now_iso(),
    }


@app.get("/api/overview")
async def get_overview(request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    (ton_usd, ton_change), cols, rules, portfolio, arb = await asyncio.gather(
        getgems_client.get_ton_rate(),
        analytics_engine.get_collections_summary(limit=250),
        db.list_sniper_rules(user_id=uid),
        undercut_engine.build_enriched_portfolio(user_id=uid),
        analytics_engine.get_arbitrage_opportunities(limit=25),
    )
    active_rules = sum(1 for r in rules if r["enabled"])
    return {
        "ton_usd": ton_usd,
        "ton_change_24h": ton_change,
        "total_collections": len(cols),
        "active_rules": active_rules,
        "portfolio_count": len(portfolio["items"]),
        "portfolio_pnl_ton": portfolio["summary"]["unrealized_pnl_ton"],
        "arbitrage_opportunities_count": len(arb),
        "live_markets": multi_market.get_live_markets(),
        "bot_connected": telegram_bot_service.is_connected,
        "dry_run": runtime_config.dry_run,
        "last_sync": utc_now_iso(),
    }


# ==============================================================================
# 2. SCANNER & LISTINGS
# ==============================================================================


@app.get("/api/scanner/listings")
async def get_scanner_listings(
    collection: str | None = Query(default=None),
    market: str | None = Query(default=None),
    search: str | None = Query(default=None),
    model: str | None = Query(default=None),
    backdrop: str | None = Query(default=None),
    symbol: str | None = Query(default=None),
    min_discount: float = Query(default=-100.0),
    min_price: float | None = Query(default=None),
    max_price: float | None = Query(default=None),
    rare_combo_only: bool = Query(default=False),
    monochrome_only: bool = Query(default=False),
    crafted_only: bool = Query(default=False),
    show_locked: bool = Query(default=True),
    visual_top_only: bool = Query(default=False),
    nice_number_only: bool = Query(default=False),
    listing_mode: str = Query(default="onchain"),
    offchain_category: str | None = Query(default=None),
    sort: str = Query(default="discount_desc"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int | None = Query(default=None, ge=0),
    page: int = Query(default=0, ge=0, le=500),
) -> dict[str, Any]:
    eff_offset = offset if offset is not None else (page * limit)
    clean_mode = (listing_mode or "onchain").strip().lower()
    is_unfiltered_home = (
        clean_mode == "onchain"
        and eff_offset == 0
        and not collection
        and not search
        and not model
        and not backdrop
        and not symbol
        and not monochrome_only
        and not crafted_only
        and not nice_number_only
    )
    if is_unfiltered_home:
        (items, total_available), arb_top = await asyncio.gather(
            analytics_engine.get_analyzed_listings_paginated(
                collection=collection,
                market=market,
                search=search,
                model=model,
                backdrop=backdrop,
                symbol=symbol,
                min_discount=min_discount,
                min_price=min_price,
                max_price=max_price,
                rare_combo_only=rare_combo_only,
                monochrome_only=monochrome_only,
                crafted_only=crafted_only,
                show_locked=show_locked,
                visual_top_only=visual_top_only,
                nice_number_only=nice_number_only,
                listing_mode=clean_mode,
                offchain_category=offchain_category,
                sort=sort,
                limit=limit,
                offset=eff_offset,
            ),
            analytics_engine.get_arbitrage_opportunities(limit=5),
        )
    else:
        items, total_available = await analytics_engine.get_analyzed_listings_paginated(
            collection=collection,
            market=market,
            search=search,
            model=model,
            backdrop=backdrop,
            symbol=symbol,
            min_discount=min_discount,
            min_price=min_price,
            max_price=max_price,
            rare_combo_only=rare_combo_only,
            monochrome_only=monochrome_only,
            crafted_only=crafted_only,
            show_locked=show_locked,
            visual_top_only=visual_top_only,
            nice_number_only=nice_number_only,
            listing_mode=clean_mode,
            offchain_category=offchain_category,
            sort=sort,
            limit=limit,
            offset=eff_offset,
        )
        arb_top = []
    has_more = (eff_offset + len(items)) < total_available and len(items) > 0
    next_min_price = (
        round(max((i.price for i in items), default=0.0), 2)
        if (sort == "price_asc" and items)
        else None
    )
    return {
        "items": [i.model_dump() for i in items],
        "arbitrage_top": [a.model_dump() for a in arb_top],
        "total": len(items),
        "total_available": total_available,
        "offset": eff_offset,
        "page": page,
        "has_more": has_more,
        "next_min_price": next_min_price,
        "listing_mode": clean_mode,
    }


@app.get("/api/nft/owner/{short_name}/{number}")
async def get_nft_owner(short_name: str, number: int) -> dict[str, Any]:
    """Resolve live Telegram NFT owner (@username or TON wallet) & status via t.me/nft/{slug} (cached 10 min)."""
    import re

    clean_short = re.sub(r"[^A-Za-z0-9]", "", (short_name or "").strip())
    if not clean_short or number <= 0:
        raise HTTPException(status_code=400, detail="Некоректний ідентифікатор подарунка")

    slug_base = clean_short
    try:
        cols = await analytics_engine.get_collections_summary(limit=250)
        matched = next((c for c in cols if c.short_name == clean_short.lower()), None)
        if matched and matched.name:
            slug_base = re.sub(r"[^A-Za-z0-9]", "", matched.name) or clean_short
    except Exception:
        pass

    slug = f"{slug_base}-{number}"
    meta = await portals_client.scrape_telegram_nft_metadata(slug)
    if not meta and slug_base.lower() != clean_short.lower():
        slug = f"{clean_short}-{number}"
        meta = await portals_client.scrape_telegram_nft_metadata(slug)

    nft_url = f"https://t.me/nft/{slug}"
    if not meta:
        return {
            "ok": False,
            "slug": slug,
            "nft_url": nft_url,
            "owner_username": None,
            "owner_name": None,
            "owner_address": None,
            "ownership_status": "offchain_hidden",
            "dm_url": None,
        }

    owner_username = meta.get("owner_username")
    return {
        "ok": True,
        "slug": meta.get("tg_id") or slug,
        "title": meta.get("title") or slug,
        "photo_url": meta.get("photo_url") or "",
        "nft_url": meta.get("nft_url") or nft_url,
        "owner": meta.get("owner") or "",
        "owner_username": owner_username,
        "owner_name": meta.get("owner_name"),
        "owner_address": meta.get("owner_address"),
        "ownership_status": meta.get("ownership_status") or "offchain_hidden",
        "dm_url": f"https://t.me/{owner_username}" if owner_username else None,
        "attributes": meta.get("attributes") or [],
    }


@app.get("/api/scanner/arbitrage")
async def get_scanner_arbitrage(limit: int = Query(default=20, ge=1, le=60)) -> dict[str, Any]:
    opps = await analytics_engine.get_arbitrage_opportunities(limit=limit)
    return {"opportunities": [o.model_dump() for o in opps]}


@app.post("/api/scanner/refresh")
async def post_scanner_refresh() -> dict[str, Any]:
    analytics_engine.clear_caches()
    cols, items = await asyncio.gather(
        analytics_engine.get_collections_summary(limit=250, force_refresh=True),
        analytics_engine.get_analyzed_listings(limit=40, force_refresh=True),
    )
    now = utc_now_iso()
    await ws_manager.broadcast(
        "market_sync",
        {"collections_count": len(cols), "listings_count": len(items), "synced_at": now},
    )
    return {
        "status": "ok",
        "refreshed_at": now,
        "collections_count": len(cols),
        "listings_count": len(items),
    }


# ==============================================================================
# 3. ANALYTICS & X-RAY
# ==============================================================================


@app.get("/api/analytics/collections")
async def get_analytics_collections(
    search: str = Query(default=""),
    sort: str = Query(default="volume_desc"),
    limit: int = Query(default=250, ge=1, le=300),
) -> dict[str, Any]:
    cols = await analytics_engine.get_collections_summary(search=search, sort=sort, limit=limit)
    heatmap = sorted(cols, key=lambda c: c.day_volume, reverse=True)[:16]
    return {
        "collections": [c.model_dump() for c in cols],
        "heatmap": [c.model_dump() for c in heatmap],
    }


@app.get("/api/analytics/collections/{short_name}/chart")
async def get_collection_chart(
    short_name: str,
    timeframe: str = Query(default="7d", pattern="^(24h|7d|30d)$"),
) -> dict[str, Any]:
    return await analytics_engine.get_collection_chart(short_name=short_name, timeframe=timeframe)


@app.get("/api/analytics/xray")
async def get_analytics_xray(query: str = Query(..., min_length=1)) -> dict[str, Any]:
    try:
        return await analytics_engine.xray_lookup(query)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/twins/search")
async def search_visual_twins_endpoint(
    query: str = Query(default=""),
    collection: str = Query(default=""),
    model: str = Query(default=""),
    backdrop: str = Query(default=""),
    symbol: str = Query(default=""),
    sort: str = Query(default="similarity"),
    limit: int = Query(default=48, ge=1, le=80),
) -> dict[str, Any]:
    """Find 1:1 visual twins across Portals, MRKT, Tonnel, Getgems & Fragment."""
    from backend.services.twins_engine import search_visual_twins

    if not any([query.strip(), collection.strip(), model.strip()]):
        raise HTTPException(status_code=400, detail="Введіть назву, посилання або номер подарунка")
    try:
        return await search_visual_twins(
            analytics_engine,
            query=query,
            collection_hint=collection,
            model_hint=model,
            backdrop_hint=backdrop,
            symbol_hint=symbol,
            sort=sort,
            limit=limit,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/analytics/whales")
async def get_analytics_whales(limit: int = Query(default=12, ge=1, le=30)) -> dict[str, Any]:
    events = await analytics_engine.get_whale_events(limit=limit)
    return {"events": [e.model_dump() for e in events]}


@app.post("/api/analytics/track-click")
async def track_market_click(request: Request, market: str = Query(default="portals")) -> dict[str, Any]:
    """Track outgoing marketplace referral clicks & active users."""
    m = (market or "portals").strip().lower()
    uid = await _resolve_request_user_id(request)
    await cloud_store.track_user_visit(uid)
    await cloud_store.track_event(f"click_{m}")
    return {"ok": True}


@app.get("/api/admin/stats")
async def get_admin_stats_endpoint(request: Request) -> dict[str, Any]:
    """Return 24/7 user DAU/WAU & referral click analytics."""
    return await cloud_store.get_admin_stats()


@app.get("/api/referrals/me")
async def get_my_referral_status(request: Request) -> dict[str, Any]:
    """Return current user's personal referral link, invite count, and 24h instant refresh boost."""
    user = await get_request_user(request)
    uid = str(user.get("tg_user_id") or "").strip()
    admin_uid = (runtime_config.tg_admin_chat_id or "").strip()
    is_admin = bool(admin_uid and uid == admin_uid)
    return await cloud_store.get_user_referral_status(uid, is_admin=is_admin)


@app.get("/api/analytics/market-overview")
async def get_analytics_market_overview() -> dict[str, Any]:
    """Global Telegram Gifts market statistics & 30-day volume split across all 5 markets."""
    from backend.services.market_stats_service import get_market_overview

    return await get_market_overview(analytics_engine)


@app.get("/api/analytics/collection/{short_name}/activity")
async def get_analytics_collection_activity(
    short_name: str,
    timeframe: str = Query(default="7d"),
    markets: str | None = Query(default=None),
) -> dict[str, Any]:
    """Extended collection overview + real sales scatter plot + live activity feed."""
    from backend.services.market_stats_service import get_collection_activity

    mkt_set = (
        {m.strip().lower() for m in markets.split(",") if m.strip() and m.strip().lower() != "all"}
        if markets
        else None
    )
    try:
        return await get_collection_activity(
            analytics_engine,
            short_name=short_name,
            timeframe=timeframe,
            markets_filter=mkt_set or None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/analytics/collection/{short_name}/crafts")
async def get_analytics_collection_crafts(short_name: str) -> dict[str, Any]:
    """Real craft statistics, daily burn/craft history & crafted models table."""
    from backend.services.market_stats_service import get_collection_crafts

    try:
        return await get_collection_crafts(analytics_engine, short_name=short_name)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/scanner/traits")
async def get_scanner_traits(collection: str = Query(default="")) -> dict[str, Any]:
    """Return full models (with images), backdrops (with radial hex) & symbols (with PNG) for Filter Sidebar."""
    from backend.services.market_stats_service import get_collection_traits_for_sidebar

    return await get_collection_traits_for_sidebar(analytics_engine, short_name=collection)


@app.get("/api/analytics/model-preview")
async def get_analytics_model_preview(
    short_name: str = Query(..., min_length=1),
    model_name: str = Query(..., min_length=1),
) -> dict[str, Any]:
    """Inspect a specific model of any collection (live listing if on sale, or real model PNG & floor)."""
    try:
        return await analytics_engine.inspect_collection_model(short_name=short_name, model_name=model_name)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/analytics/trends")
async def get_analytics_trends(
    force_refresh: bool = Query(default=False),
    collection: str | None = Query(default=None),
) -> dict[str, Any]:
    """Return all 80 official backdrops (or all backdrops of a chosen collection) + top visual picks."""
    trends, top_visual = await asyncio.gather(
        trend_tracker.get_trends(force_refresh=force_refresh, collection=collection),
        analytics_engine.get_analyzed_listings(sort="visual_desc", limit=10),
    )
    return {
        **trends,
        "top_visual_picks": [it.model_dump() for it in top_visual[:8]],
    }


@app.get("/api/analytics/pixel-colors")
async def get_analytics_pixel_colors(
    photo_url: str = Query(..., min_length=8),
    model: str = Query(default=""),
    backdrop: str = Query(default=""),
    symbol: str = Query(default=""),
) -> dict[str, Any]:
    """Fast real pixel color extraction & CV harmony analysis for any opened NFT card."""
    attrs: list[dict[str, str]] = []
    if model.strip():
        attrs.append({"type": "model", "value": model.strip()})
    if backdrop.strip():
        attrs.append({"type": "backdrop", "value": backdrop.strip()})
    if symbol.strip():
        attrs.append({"type": "symbol", "value": symbol.strip()})

    result = await visual_analyzer.analyze_image_pixels(photo_url.strip(), attrs, timeout=5.0)
    return {
        "ok": True,
        "photo_url": photo_url.strip(),
        **result,
    }


@app.post("/api/analytics/vision-score")
async def post_analytics_vision_score(body: VisionScoreRequest) -> dict[str, Any]:
    """Run deep pixel CV + optional Gemini/OpenAI AI Vision evaluation on a listing."""
    photo_url = body.photo_url.strip()
    collection_name = body.collection_name.strip()
    number = body.number
    attributes = body.attributes
    price = body.price
    fair_value = body.fair_value

    if not photo_url and body.listing_id:
        listings = await analytics_engine.get_analyzed_listings(limit=60)
        matched = next((x for x in listings if x.id == body.listing_id or x.tg_id == body.listing_id), None)
        if matched:
            photo_url = matched.photo_url
            collection_name = collection_name or matched.collection_name
            number = number or matched.number
            attributes = attributes or [a.model_dump() for a in matched.attributes]
            price = price if price is not None else matched.price
            fair_value = fair_value if fair_value is not None else matched.fair_value

    if not photo_url and not attributes:
        raise HTTPException(status_code=400, detail="Вкажіть photo_url або listing_id для візуальної оцінки")

    result = await visual_analyzer.evaluate_with_ai_vision(
        photo_url=photo_url,
        collection_name=collection_name,
        number=number,
        attributes=attributes,
        price=price,
        fair_value=fair_value,
    )
    return {
        "ok": True,
        "listing_id": body.listing_id,
        "photo_url": photo_url,
        **result,
    }


@app.post("/api/telegram/webhook")
async def post_telegram_webhook(request: Request) -> dict[str, Any]:
    """Receive Telegram Bot API webhook updates for 24/7 Vercel Serverless mode."""
    try:
        update_data = await request.json()
    except Exception:
        return {"ok": False, "error": "invalid_json"}
    processed = await telegram_bot_service.process_webhook_update(update_data)
    return {"ok": True, "processed": processed}


@app.post("/api/telegram/setup-webhook")
async def post_telegram_setup_webhook(request: Request) -> dict[str, Any]:
    """Activate official Telegram Webhook on Vercel so @GiftKit_bot runs 24/7 with laptop OFF."""
    sig = (request.headers.get("X-Bot-Sync-Signature") or "").strip()
    if not auth_service.verify_bot_sync_signature(sig):
        raise HTTPException(status_code=403, detail="Forbidden")
    base_url = (runtime_config.webapp_url or "").strip().rstrip("/")
    if not base_url.startswith("https://") or "t.me" in base_url:
        base_url = "https://giftkit-ten.vercel.app"
    webhook_url = f"{base_url}/api/telegram/webhook"
    return await telegram_bot_service.configure_webhook(webhook_url)


@app.api_route("/api/cron/sniper-tick", methods=["GET", "POST"])
async def cron_sniper_tick(request: Request) -> dict[str, Any]:
    """24/7 Cloud Sniper Cron endpoint (triggered by GitHub Actions / Vercel Cron with laptop OFF)."""
    # Hydrate latest market credentials & MRKT snapshot from persistent CloudStore if available
    if cloud_store.is_configured:
        try:
            creds = await cloud_store.load_market_credentials()
            if creds:
                runtime_config.apply_overrides(creds)
            snap = await cloud_store.load_mrkt_snapshot()
            if isinstance(snap, dict):
                mrkt_client.ingest_pushed_snapshot(
                    collections=snap.get("collections") if isinstance(snap.get("collections"), dict) else None,
                    listings=snap.get("listings") if isinstance(snap.get("listings"), list) else None,
                )
        except Exception as exc:
            logger.debug(f"Cron cloud hydrate skipped: {exc}")

    # Ensure Telegram sender is wired even on Vercel cold start
    sniper_engine.register_telegram_sender(telegram_bot_service.send_sniper_alert)

    alerts = await sniper_engine.evaluate_once()
    return {
        "ok": True,
        "vercel": IS_VERCEL,
        "cloud_store": cloud_store.is_configured,
        "triggered_alerts": len(alerts),
        "alerts": [a.get("title") for a in alerts],
        "timestamp": utc_now_iso(),
    }


# ==============================================================================
# 4. SNIPER RULES & OFFERS
# ==============================================================================


@app.get("/api/sniper/rules")
async def get_sniper_rules(request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    rules = await db.list_sniper_rules(user_id=uid)
    state_envelope = await db.export_user_state(uid)
    return {"rules": rules, "state_envelope": state_envelope}


@app.post("/api/sniper/rules")
async def create_sniper_rule(request: Request, body: SniperRuleCreate) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    created = await db.create_sniper_rule(body.model_dump(), user_id=uid)
    state_envelope = await db.export_user_state(uid)
    return {**created, "rule": created, "state_envelope": state_envelope}


@app.patch("/api/sniper/rules/{rule_id}")
async def update_sniper_rule(
    rule_id: int,
    request: Request,
    body: SniperRuleUpdate,
) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    updated = await db.update_sniper_rule(rule_id, body.model_dump(exclude_none=True), user_id=uid)
    if not updated:
        raise HTTPException(status_code=404, detail="Правило снайпера не знайдено")
    state_envelope = await db.export_user_state(uid)
    return {**updated, "rule": updated, "state_envelope": state_envelope}


@app.delete("/api/sniper/rules/{rule_id}")
async def delete_sniper_rule(rule_id: int, request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    deleted = await db.delete_sniper_rule(rule_id, user_id=uid)
    if not deleted:
        raise HTTPException(status_code=404, detail="Правило снайпера не знайдено")
    state_envelope = await db.export_user_state(uid)
    return {"deleted": True, "id": rule_id, "state_envelope": state_envelope}


@app.get("/api/sniper/alerts")
async def get_sniper_alerts(
    request: Request,
    limit: int = Query(default=30, ge=1, le=100),
) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    alerts = await db.list_alert_logs(limit=limit, user_id=uid)
    return {"alerts": alerts}


@app.post("/api/sniper/test-alert")
async def post_sniper_test_alert(request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    try:
        return await sniper_engine.trigger_test_alert(user_id=uid)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/offers")
async def get_offers(request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    offers, radar, cols = await asyncio.gather(
        db.list_offers(user_id=uid),
        analytics_engine.get_offer_radar(limit=12),
        analytics_engine.get_collections_summary(limit=100),
    )
    col_by_short = {c.short_name: c for c in cols}
    enriched_offers: list[dict[str, Any]] = []
    for o in offers:
        col = col_by_short.get(o["collection_short_name"])
        floor = col.floor_price if col else round(o["bid_price"] * 1.2, 2)
        best_market_offer = col.best_offer if col else round(o["bid_price"] - 0.1, 2)
        enriched_offers.append(
            {
                **o,
                "photo_url": col.photo_url if col else f"https://nft.fragment.com/collection/{o['collection_short_name']}.webp",
                "current_floor": floor,
                "best_market_offer": best_market_offer,
                "is_top_offer": o["bid_price"] >= best_market_offer,
                "est_profit_ton": round(floor * 0.95 - o["bid_price"], 2),
            }
        )
    state_envelope = await db.export_user_state(uid)
    return {"offers": enriched_offers, "radar": radar, "state_envelope": state_envelope}


@app.post("/api/offers")
async def create_offer(request: Request, body: UserOfferCreate) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    created = await db.create_offer(body.model_dump(), user_id=uid)
    state_envelope = await db.export_user_state(uid)
    return {**created, "offer": created, "state_envelope": state_envelope}


@app.post("/api/offers/{offer_id}/outbid")
async def outbid_offer(
    offer_id: int,
    request: Request,
    body: OfferOutbidRequest | None = Body(default=None),
) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    step = body.step if body else 0.1
    updated = await db.bump_offer(offer_id, step=step, user_id=uid)
    if not updated:
        raise HTTPException(status_code=404, detail="Офер не знайдено")
    state_envelope = await db.export_user_state(uid)
    return {**updated, "offer": updated, "state_envelope": state_envelope}


@app.delete("/api/offers/{offer_id}")
async def delete_offer(offer_id: int, request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    deleted = await db.delete_offer(offer_id, user_id=uid)
    if not deleted:
        raise HTTPException(status_code=404, detail="Офер не знайдено")
    state_envelope = await db.export_user_state(uid)
    return {"deleted": True, "id": offer_id, "state_envelope": state_envelope}


# ==============================================================================
# 5. PORTFOLIO & SMART AUTO-UNDERCUT
# ==============================================================================


@app.get("/api/portfolio")
async def get_portfolio(request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    pf = await undercut_engine.build_enriched_portfolio(user_id=uid)
    state_envelope = await db.export_user_state(uid)
    return {**pf, "state_envelope": state_envelope}


@app.post("/api/portfolio")
async def create_portfolio_item(request: Request, body: PortfolioCreate) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    created = await db.create_portfolio_item(body.model_dump(), user_id=uid)
    enriched = await undercut_engine.get_enriched_item(created["id"], user_id=uid)
    state_envelope = await db.export_user_state(uid)
    base = enriched or created
    return {**base, "state_envelope": state_envelope}


@app.patch("/api/portfolio/{item_id}")
async def update_portfolio_item(
    item_id: int,
    request: Request,
    body: PortfolioUpdate,
) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    updated = await db.update_portfolio_item(item_id, body.model_dump(exclude_none=True), user_id=uid)
    if not updated:
        raise HTTPException(status_code=404, detail="Позицію в портфелі не знайдено")
    enriched = await undercut_engine.get_enriched_item(item_id, user_id=uid)
    state_envelope = await db.export_user_state(uid)
    base = enriched or updated
    return {**base, "state_envelope": state_envelope}


@app.post("/api/portfolio/{item_id}/apply-undercut")
async def apply_portfolio_undercut(item_id: int, request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    try:
        res = await undercut_engine.apply_undercut(item_id, user_id=uid)
        state_envelope = await db.export_user_state(uid)
        return {**res, "state_envelope": state_envelope}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/portfolio/{item_id}/simulate-competitor")
async def simulate_competitor(
    item_id: int,
    request: Request,
    body: SimulateCompetitorRequest | None = Body(default=None),
) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    drop = body.drop_ton if body else 0.1
    try:
        res = await undercut_engine.simulate_competitor_undercut(item_id, drop_ton=drop, user_id=uid)
        state_envelope = await db.export_user_state(uid)
        return {**res, "state_envelope": state_envelope}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/portfolio/{item_id}")
async def delete_portfolio_item(item_id: int, request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    deleted = await db.delete_portfolio_item(item_id, user_id=uid)
    if not deleted:
        raise HTTPException(status_code=404, detail="Позицію в портфелі не знайдено")
    state_envelope = await db.export_user_state(uid)
    return {"deleted": True, "id": item_id, "state_envelope": state_envelope}


# ==============================================================================
# 6. MARKETS, BOT, RISK SETTINGS & TRADE EXECUTION
# ==============================================================================


@app.get("/api/markets/mtproto/status")
async def get_mtproto_status() -> dict[str, Any]:
    return {
        **mtproto_auth.get_status(),
        "mrkt_live": mrkt_client.last_live_ok,
        "mrkt_error": mrkt_client.last_error,
        "tonnel_live": tonnel_client.last_live_ok,
        "tonnel_error": tonnel_client.last_error,
    }


@app.post("/api/markets/mtproto/send-code")
async def post_mtproto_send_code(body: dict[str, Any] = Body(...)) -> dict[str, Any]:
    if IS_VERCEL:
        raise HTTPException(
            status_code=400,
            detail="Авторизація MTProto виконується на локальному ПК (скрипт connect_telegram_session.py), після чого токени автосинхронізуються сюди.",
        )
    phone = str(body.get("phone") or "").strip()
    res = await mtproto_auth.send_login_code(phone)
    if res.get("already_authorized"):
        await _push_market_credentials_to_vercel()
    return res


@app.post("/api/markets/mtproto/verify-code")
async def post_mtproto_verify_code(body: dict[str, Any] = Body(...)) -> dict[str, Any]:
    if IS_VERCEL:
        raise HTTPException(
            status_code=400,
            detail="Авторизація MTProto виконується на локальному ПК, після чого токени автосинхронізуються сюди.",
        )
    code = str(body.get("code") or "").strip()
    password = str(body.get("password") or "").strip()
    phone = str(body.get("phone") or "").strip()
    res = await mtproto_auth.verify_login_code(code=code, password=password, phone=phone)
    if res.get("ok"):
        analytics_engine.clear_caches()
        await _push_market_credentials_to_vercel()
    return res


@app.post("/api/markets/mtproto/refresh")
async def post_mtproto_refresh() -> dict[str, Any]:
    if IS_VERCEL:
        return {"ok": False, "error": "Запустіть локальний бекенд для автооновлення через Telethon"}
    res = await mtproto_auth.refresh_all_init_data()
    analytics_engine.clear_caches()
    await _push_market_credentials_to_vercel()
    return {"ok": True, **res, "status": mtproto_auth.get_status()}


@app.get("/api/settings")
async def get_settings(request: Request) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    data = runtime_config.as_public_dict(
        bot_connected=telegram_bot_service.is_connected,
        live_markets=multi_market.get_live_markets(),
    )
    data["bot_username"] = telegram_bot_service.bot_username
    data["today_spent_ton"] = round(await db.get_today_spent_ton(user_id=uid), 2)
    return data


@app.patch("/api/settings")
async def patch_settings(request: Request, body: SettingsUpdate) -> dict[str, Any]:
    updates = body.model_dump(exclude_none=True)
    if IS_VERCEL:
        # Allow user to supply their own MRKT/Tonnel initData in the Markets tab, protect bot/AI keys
        protected = SECRET_KEYS - {"mrkt_init_data", "tonnel_init_data", "portals_init_data"}
        for secret_k in protected:
            updates.pop(secret_k, None)
    old_token = runtime_config.tg_bot_token
    await db.save_settings(updates)
    if "mrkt_init_data" in updates or "tonnel_init_data" in updates:
        analytics_engine.clear_caches()
        if not IS_VERCEL:
            await _push_market_credentials_to_vercel()

    if "tg_bot_token" in updates and runtime_config.tg_bot_token != old_token:
        if IS_VERCEL:
            await telegram_bot_service.stop()
        else:
            await telegram_bot_service.restart()

    if any(k in updates for k in ("getgems_api_key", "portals_init_data", "mrkt_init_data", "tonnel_init_data")):
        analytics_engine.clear_caches()

    return await get_settings(request)


@app.post("/api/settings/test-telegram")
async def test_telegram() -> dict[str, Any]:
    return await telegram_bot_service.send_test_message()


@app.post("/api/trade/execute")
async def execute_trade(request: Request, body: TradeExecuteRequest) -> dict[str, Any]:
    user = await get_request_user(request)
    uid = user["tg_user_id"]
    price = round(float(body.price), 2)
    today_spent = await db.get_today_spent_ton(user_id=uid)

    if price > runtime_config.max_single_buy_ton:
        raise HTTPException(
            status_code=400,
            detail=f"Ціна {price} TON перевищує ліміт однієї угоди ({runtime_config.max_single_buy_ton} TON). Змініть ліміт у Налаштуваннях.",
        )
    if today_spent + price > runtime_config.daily_limit_ton:
        raise HTTPException(
            status_code=400,
            detail=f"Перевищено денний ліміт витрат ({today_spent:.1f} + {price} > {runtime_config.daily_limit_ton} TON).",
        )

    is_dry = runtime_config.dry_run
    mode = "DRY_RUN" if is_dry else "LIVE"

    await db.record_trade(body.listing_id, body.short_name, price, is_dry, user_id=uid)
    target_list = body.auto_list_price or round(
        max((body.fair_value or price * 1.18) * 0.97, price * 1.15), 2
    )
    created = await db.create_portfolio_item(
        {
            "tg_id": body.tg_id or f"{body.collection_name.replace(' ', '')}-{body.number}",
            "collection_name": body.collection_name,
            "short_name": body.short_name,
            "number": body.number,
            "photo_url": body.photo_url,
            "buy_price": price,
            "listed_price": target_list,
            "market": body.market,
            "auto_undercut_enabled": True,
            "undercut_mode": "notify",
            "min_price_guard": round(price * 1.07, 2),
            "undercut_step": 0.05,
            "status": "listed",
        },
        user_id=uid,
    )
    enriched = await undercut_engine.get_enriched_item(created["id"], user_id=uid) or created
    state_envelope = await db.export_user_state(uid)

    msg = (
        f"[DRY RUN] Симуляція купівлі {body.collection_name} #{body.number} за {price} TON успішна. Додано в портфель."
        if is_dry
        else f"[LIVE] Ордер на купівлю {body.collection_name} #{body.number} за {price} TON виконано. Додано в портфель."
    )
    await db.add_alert_log(
        alert_type="trade",
        listing_id=body.listing_id,
        title=f"Купівля [{mode}]: {body.collection_name} #{body.number}",
        summary=msg,
        payload=enriched,
        user_id=uid,
    )
    await ws_manager.broadcast("trade_executed", {"mode": mode, "item": enriched, "message": msg})

    return {
        "ok": True,
        "dry_run": is_dry,
        "mode": mode,
        "message": msg,
        "portfolio_item": enriched,
        "state_envelope": state_envelope,
    }


# ==============================================================================
# 7. WEBSOCKET /ws/live
# ==============================================================================


@app.websocket("/ws/live")
async def websocket_live(ws: WebSocket) -> None:
    await ws_manager.connect(ws)
    try:
        await ws.send_json(
            {
                "type": "connected",
                "data": {
                    "app": "TON Gift Terminal Pro",
                    "live_markets": multi_market.get_live_markets(),
                    "dry_run": runtime_config.dry_run,
                },
                "timestamp": utc_now_iso(),
            }
        )
        while True:
            text = await ws.receive_text()
            if text.strip().lower() == "ping":
                await ws.send_json({"type": "pong", "timestamp": utc_now_iso()})
    except WebSocketDisconnect:
        await ws_manager.disconnect(ws)
    except Exception:
        await ws_manager.disconnect(ws)


# ==============================================================================
# 8. STATIC FRONTEND SERVING (if frontend/dist is built)
# ==============================================================================

_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.exists() and (_FRONTEND_DIST / "index.html").exists():
    assets_dir = _FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("ws/"):
            raise HTTPException(status_code=404, detail="Not Found")
        candidate = _FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(_FRONTEND_DIST / "index.html"))
