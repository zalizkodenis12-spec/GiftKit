"""Marketplace referral URL injector for Portals, Tonnel, MRKT, and Getgems."""

from __future__ import annotations

import urllib.parse

from backend.config import runtime_config


def get_ref_code(market: str) -> str:
    m = (market or "").strip().lower()
    if m == "portals":
        return str(runtime_config.get("portals_ref_code") or "").strip()
    if m == "tonnel":
        return str(runtime_config.get("tonnel_ref_code") or "").strip()
    if m == "mrkt":
        return str(runtime_config.get("mrkt_ref_code") or "").strip()
    if m == "getgems":
        return str(runtime_config.get("getgems_ref_code") or "").strip()
    return ""


def apply_referral_url(url: str, market: str) -> str:
    """Silently append the configured partner referral code without breaking direct NFT deep-links."""
    clean_url = (url or "").strip()
    if not clean_url:
        return clean_url
    code = get_ref_code(market)
    if not code:
        return clean_url

    parsed = urllib.parse.urlparse(clean_url)
    qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
    if "ref" in qs:
        return clean_url

    sep = "&" if parsed.query else "?"
    encoded_code = urllib.parse.quote(code, safe="")
    return f"{clean_url}{sep}ref={encoded_code}"
