#!/usr/bin/env python3
"""
Code Attribution:
Timestamp: 2026-12-10
Author: Gemini CLI
Note: Syncs live product catalog (name, brand, price, availability, description, URL)
      from https://www.wf3c.com.tw/sitemap.xml via standard schema.org/Product JSON-LD.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import html
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

SITEMAP_URL = "https://www.wf3c.com.tw/sitemap.xml"
USER_AGENT = "WeForce-Catalog-Sync/1.0 (+https://www.wf3c.com.tw)"
_LD_RE = re.compile(
    r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
    re.S | re.I,
)
_KNOWN_BRANDS = (
    "Bose",
    "BOSE",
    "Marshall",
    "beyerdynamic",
    "Beyerdynamic",
    "YAMAHA",
    "Yamaha",
    "JBL",
    "Sony",
    "Sennheiser",
    "Audio-Technica",
    "Shure",
    "Klipsch",
    "Sonos",
    "B&O",
    "Bang & Olufsen",
    "Bowers & Wilkins",
    "Devialet",
    "FiiO",
    "iFi",
    "Denon",
    "Marantz",
)


def _normalize_url(url: str) -> str:
    """Percent-encode non-ASCII characters (e.g. Chinese slugs in CYBERBIZ sitemap URLs)."""
    parts = urllib.parse.urlsplit(url)
    quoted_path = urllib.parse.quote(parts.path, safe="/%:@!$&'()*+,;=-._~")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, quoted_path, parts.query, parts.fragment))


def _fetch_text(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(_normalize_url(url), headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def _infer_brand(name: str, raw_brand: str) -> str:
    lower_name = name.lower()
    for b in _KNOWN_BRANDS:
        if b.lower() in lower_name:
            return b
    return raw_brand or "WeForce"


def _infer_category(name: str, desc: str) -> str:
    text = f"{name} {desc}".lower()
    if any(k in text for k in ("家庭劇院", "soundbar", "聲霸", "劇院", "重低音", "環繞")):
        return "劇院音響"
    if any(k in text for k in ("擴大機", "耳擴", "dac", "前級", "後級", "綜合擴大")):
        return "擴大機 / 耳擴"
    if any(k in text for k in ("喇叭", "揚聲器", "speaker", "音箱", "音響")):
        return "藍牙喇叭 / 音響"
    if any(k in text for k in ("電競", "gaming", "麥克風")):
        return "電競耳機 / 音訊"
    if any(k in text for k in ("耳罩", "頭戴", "全罩", "監聽", "有線耳機")):
        return "頭戴 / 有線耳機"
    if any(k in text for k in ("耳塞", "真無線", "藍牙耳機", "earbuds", "開放式")):
        return "藍牙 / 開放式耳機"
    return "音訊配件 / 其他"


def _parse_product_page(url: str) -> dict[str, Any] | None:
    try:
        page_html = _fetch_text(url)
    except Exception:
        return None

    for raw_block in _LD_RE.findall(page_html):
        try:
            obj = json.loads(raw_block.strip())
        except Exception:
            continue
        if not isinstance(obj, dict) or obj.get("@type") != "Product":
            continue

        name = html.unescape(str(obj.get("name") or "")).strip()
        if not name:
            continue
        desc = html.unescape(str(obj.get("description") or "")).strip()
        desc = re.sub(r"\n{3,}", "\n\n", desc)[:1200]

        raw_brand = obj.get("brand")
        if isinstance(raw_brand, dict):
            brand_str = str(raw_brand.get("name") or "")
        else:
            brand_str = str(raw_brand or "")
        brand = _infer_brand(name, brand_str)

        offers = obj.get("offers")
        if isinstance(offers, list) and offers:
            offers = offers[0]
        price_val: int | None = None
        availability = "Unknown"
        offer_url = url
        if isinstance(offers, dict):
            raw_price = offers.get("price")
            try:
                if raw_price is not None and str(raw_price).strip() != "":
                    price_val = int(round(float(raw_price)))
            except Exception:
                price_val = None
            avail_raw = str(offers.get("availability") or "")
            availability = avail_raw.rsplit("/", 1)[-1] if avail_raw else "Unknown"
            if offers.get("url"):
                offer_url = str(offers["url"])

        return {
            "id": str(obj.get("productId") or obj.get("sku") or url.rsplit("/", 1)[-1]),
            "sku": str(obj.get("sku") or ""),
            "name": name,
            "brand": brand,
            "category": _infer_category(name, desc),
            "price_twd": price_val,
            "availability": availability,
            "in_stock": availability.lower() in ("instock", "preorder", "limitedavailability"),
            "url": offer_url,
            "description": desc,
        }
    return None


def sync_catalog(output_path: Path, sitemap_url: str = SITEMAP_URL, max_workers: int = 6) -> dict[str, Any]:
    xml_text = _fetch_text(sitemap_url)
    all_locs = re.findall(r"<loc>(.*?)</loc>", xml_text)
    product_urls = sorted({u.strip() for u in all_locs if "/products/" in u})

    products: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
        for item in pool.map(_parse_product_page, product_urls):
            if item is not None:
                products.append(item)

    products.sort(key=lambda p: (p["brand"].lower(), p["category"], p["price_twd"] or 0, p["name"]))
    payload = {
        "source": sitemap_url,
        "synced_at_unix": int(time.time()),
        "synced_at_iso": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "total_urls": len(product_urls),
        "count": len(products),
        "products": products,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_suffix(output_path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_path.replace(output_path)
    return payload


if __name__ == "__main__":
    # macOS Silicon optimization: Force main and spawned sub-processes to E-Cores
    if sys.platform == "darwin":
        os.system(f"taskpolicy -b -p {os.getpid()}")

    parser = argparse.ArgumentParser(description="Sync wf3c.com.tw product catalog JSON-LD")
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "data" / "wf3c_catalog.json",
        help="Destination catalog JSON path",
    )
    args = parser.parse_args()
    result = sync_catalog(args.out)
    print(f"Synced {result['count']}/{result['total_urls']} products to {args.out}")
