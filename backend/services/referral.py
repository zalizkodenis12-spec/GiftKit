"""Marketplace referral URL injector for Portals (t.me/portals/market?startapp=...) and other markets."""

from __future__ import annotations

import urllib.parse

from backend.config import runtime_config


DEFAULT_PORTALS_REF = "pjahplje"


def get_ref_code(market: str) -> str:
    m = (market or "").strip().lower()
    if m == "portals":
        return str(runtime_config.get("portals_ref_code") or DEFAULT_PORTALS_REF).strip()
    if m == "tonnel":
        return str(runtime_config.get("tonnel_ref_code") or "").strip()
    if m == "mrkt":
        return str(runtime_config.get("mrkt_ref_code") or "").strip()
    if m == "getgems":
        return str(runtime_config.get("getgems_ref_code") or "").strip()
    return ""


def build_portals_url(item_id: str | None = None, collection_id: str | None = None) -> str:
    """Build official t.me/portals/market deep-link with user's referral code embedded in startapp."""
    code = get_ref_code("portals")
    clean_item = (item_id or "").strip()
    clean_col = (collection_id or "").strip()

    if clean_item and not clean_item.startswith(("tonnel-", "mrkt-", "getgems-", "fragment-", "fallback-", "xray-")):
        startapp = f"gift_{clean_item}_{code}" if code else f"gift_{clean_item}"
        return f"https://t.me/portals/market?startapp={startapp}"
    if clean_col:
        startapp = f"collection-{clean_col}_{code}" if code else f"collection-{clean_col}"
        return f"https://t.me/portals/market?startapp={startapp}"
    return f"https://t.me/portals/market?startapp={code}" if code else "https://t.me/portals/market"


def apply_referral_url(url: str, market: str) -> str:
    """Silently inject the configured partner referral code without breaking direct NFT deep-links."""
    clean_url = (url or "").strip()
    if not clean_url:
        return clean_url

    m = (market or "").strip().lower()
    code = get_ref_code(m)
    if not code:
        return clean_url

    # Portals official startapp format: https://t.me/portals/market?startapp=gift_{id}_{ref}
    if m == "portals" or "t.me/portals" in clean_url.lower():
        parsed = urllib.parse.urlparse(clean_url)
        qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
        startapp_vals = qs.get("startapp") or []
        if startapp_vals:
            sa = startapp_vals[0].strip()
            if code in sa:
                return f"https://t.me/portals/market?startapp={sa}"
            return f"https://t.me/portals/market?startapp={sa}_{code}"
        return f"https://t.me/portals/market?startapp={code}"

    parsed = urllib.parse.urlparse(clean_url)
    qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
    if "ref" in qs:
        return clean_url

    sep = "&" if parsed.query else "?"
    encoded_code = urllib.parse.quote(code, safe="")
    return f"{clean_url}{sep}ref={encoded_code}"
