#!/usr/bin/env python3
"""Verify IPTV M3U sources and write a clean, working Spanish playlist."""

import argparse
import concurrent.futures
import gzip
import os
import re
import ssl
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

ARGENTINA_AR_URL = "https://iptv-org.github.io/iptv/countries/ar.m3u"
IPTV_ORG_SPA_URL = "https://iptv-org.github.io/iptv/languages/spa.m3u"
TNT_SERIE_SV_URL = "https://raw.githubusercontent.com/JMigue85/IPTV-SV/efc8db06df2aac44c794f91c2bc2e14f10f59026/IPTVSV.m3u"
IPTV_SV_ALT_URL = "https://raw.githubusercontent.com/JMigue85/IPTV-SV/00ff5f62b9b3170481ef84e81228282540dc760f/IPTVSV.m3u"
CARTOONS_LATINO_URL = "https://gist.githubusercontent.com/arevalocarloseduardo/2efb8f7003237dc20a32d5fdfde27d76/raw/f1bfa6f9f6778b063bd5aee984124a82ffe49ef8/cartoons-latino.m3u"
ALL_ANIMATION_URL = "https://gist.githubusercontent.com/lquessenberry/61893fd8f98372306371dee2741c5d93/raw/d418c80bdc66ab66856c11a8a239cafe0f66154d/all-animation.m3u"
IPTV_ORG_SPORTS_URL = "https://iptv-org.github.io/iptv/categories/sports.m3u"
DELMI_TV_URL = "https://raw.githubusercontent.com/delmitv/lista-IPTV/main/lista.m3u"
FREE_TV_GLOBAL_URL = "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8"

SOURCE_SPECS = [
    ("argentina_ar", ARGENTINA_AR_URL),
    ("iptv_org_spa", IPTV_ORG_SPA_URL),
    ("tnt_serie_sv", TNT_SERIE_SV_URL),
    ("iptv_sv_alt", IPTV_SV_ALT_URL),
    ("cartoons_latino", CARTOONS_LATINO_URL),
    ("all_animation", ALL_ANIMATION_URL),
    ("iptv_org_sports", IPTV_ORG_SPORTS_URL),
    ("delmitv_es", DELMI_TV_URL),
    ("free_tv_global", FREE_TV_GLOBAL_URL),
]
DEFAULT_SOURCES = [url for _, url in SOURCE_SPECS]
DEFAULT_OUTPUT = os.path.join("app", "src", "main", "assets", "verified_spanish.m3u")
DEFAULT_UA = (
    "Mozilla/5.0 (Linux; Android 11; Android TV) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
VLC_UA = "VLC/3.0.20 LibVLC/3.0.20"

UNSTABLE_RE = re.compile(
    r"\[geo-?blocked\]|geo-?bloqueo|[\[(]\s*not?\s*24/7\s*[\])]", re.IGNORECASE
)
MIRROR_TAG_RE = re.compile(
    r"\s*(?:[\[(]\s*(?:opci[oó]n|opc\.?)\s*\d+\s*[\])]|\bopc(?:i[oó]n)?\.?\s*\d+\b|\[v\d+\]|\bno\s*24/7\])",
    re.IGNORECASE,
)
GROUP_TITLE_RE = re.compile(r'group-title="([^"]*)"', re.IGNORECASE)
TVG_ID_RE = re.compile(r'tvg-id="([^"]*)"', re.IGNORECASE)
TVG_COUNTRY_RE = re.compile(r'tvg-country="([^"]*)"', re.IGNORECASE)
COUNTRY_PIPE_RE = re.compile(r"\s*\|\s*[a-z]{2}\b", re.IGNORECASE)
URL_TVG_RE = re.compile(
    r'(?:url-tvg|x-tvg-url|tvg-url)=("[^"]*"|\'[^\']*\')', re.IGNORECASE
)
BRACKETS_RE = re.compile(r"\([^)]*\)|\[[^\]]*\]")
QUALITY_TOKEN_RE = re.compile(r"\b(?:4k|uhd|fhd|hd|sd|2160p|1440p|1080p|720p|576p|480p)\b")
NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
COUNTRY_GROUP_MAP = {
    "argentina": "ar",
    "chile": "cl",
    "chile tv": "cl",
    "mexico": "mx",
    "colombia": "co",
    "peru": "pe",
    "espana": "es",
    "paraguay": "py",
    "uruguay": "uy",
    "ecuador": "ec",
    "bolivia": "bo",
    "venezuela": "ve",
    "costa rica": "cr",
    "guatemala": "gt",
    "republica dominicana": "do",
    "el salvador": "sv",
    "honduras": "hn",
    "panama": "pa",
}
PLUTO_ALIASES = {
    "bob esponja pantalones cuadrados": "bob esponja",
    "comedy central south park": "south park",
    "nickelodeon icarly": "icarly",
    "euronews espanol": "euronews",
    "mtv catfish tv show": "mtv catfish",
    "pluto tv series de sci fi": "pluto tv series sci fi",
    "rookie blue policias novatos": "rookie blue",
    "one piece spain": "one piece",
    "pluto tv el reino infantil": "el reino infantil",
    "wipe out": "wipeout",
    "nature time": "naturetime",
    "los nuevos detectives": "the new detectives",
    "pluto tv los nuevos detectives": "the new detectives",
    "embrujadas": "hechiceras",
    "mtv verguenza ajena": "mtv ridiculousness",
    "pluto tv melrose place": "melrose place",
    "bbc top gear": "top gear",
    "realmadrid tv": "real madrid",
    "real madrid tv": "real madrid",
    "mr bean animated es": "mr bean animated",
    "the walking dead en espanol": "the walking dead by amc",
    "los simpson latino": "los simpson",
    "el chavo tv": "el chavo del 8",
    "chespirito tv": "chespirito",
    "csi miami en espanol": "csi miami",
    "cops en espanol": "cops",
    "patrulla canina": "paw patrol patrulla de cachorros",
    "super campeones": "captain tsubasa",
    "caballeros del zodiaco": "los caballeros del zodiaco",
    "runtime espanol": "runtime",
    "comedy central en espanol": "comedy central",
}


def strip_accents_lower(text):
    decomposed = unicodedata.normalize("NFD", text or "")
    return "".join(c for c in decomposed if unicodedata.category(c) != "Mn").lower()


def is_pluto_url(url):
    lower = (url or "").lower()
    return "jmp2.uk/plu-" in lower or "pluto.tv" in lower


def extract_group_title(extinf):
    m = GROUP_TITLE_RE.search(extinf or "")
    return m.group(1).strip() if m else ""


def extract_country_key(extinf, name):
    m_ctry = TVG_COUNTRY_RE.search(extinf or "")
    if m_ctry and m_ctry.group(1).strip():
        val = strip_accents_lower(m_ctry.group(1).strip())
        if val in COUNTRY_GROUP_MAP:
            return COUNTRY_GROUP_MAP[val]
        if len(val) == 2 and val.isalpha():
            return val
    m_id = TVG_ID_RE.search(extinf or "")
    if m_id and m_id.group(1).strip():
        core = m_id.group(1).strip().lower().split("@", 1)[0]
        if "." in core:
            suffix = core.rsplit(".", 1)[-1]
            if len(suffix) == 2 and suffix.isalpha():
                return suffix
    grp = strip_accents_lower(extract_group_title(extinf))
    for part in re.split(r"[;|]", grp):
        p = part.strip()
        if p in COUNTRY_GROUP_MAP:
            return COUNTRY_GROUP_MAP[p]
    m_pipe = re.search(r"\|\s*([a-z]{2})\b", name or "", re.IGNORECASE)
    if m_pipe:
        return m_pipe.group(1).lower()
    return ""


def strip_mirror_suffix_in_extinf(extinf):
    if "," not in extinf:
        return extinf
    head, title = extinf.rsplit(",", 1)
    cleaned = MIRROR_TAG_RE.sub("", title)
    cleaned = cleaned.replace("✪", "").replace("★", "").replace("☆", "")
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return f"{head},{cleaned or title.strip()}"


def canonical_channel_key(name):
    stripped = strip_accents_lower(name)
    stripped = MIRROR_TAG_RE.sub(" ", stripped)
    stripped = COUNTRY_PIPE_RE.sub(" ", stripped)
    stripped = stripped.replace("✪", " ").replace("★", " ").replace("☆", " ")
    stripped = BRACKETS_RE.sub(" ", stripped)
    stripped = QUALITY_TOKEN_RE.sub(" ", stripped)
    normalized = NON_ALNUM_RE.sub(" ", stripped).strip()
    return PLUTO_ALIASES.get(normalized, normalized)
DIRECT_STREAM_CT_PREFIXES = (
    "video/",
    "audio/",
    "application/octet-stream",
    "application/vnd.apple.mpegurl",
    "application/x-mpegurl",
    "application/dash+xml",
)
SSL_CTX = ssl.create_default_context()


def fetch_text(url, timeout=20.0):
    req = urllib.request.Request(url, headers={"User-Agent": DEFAULT_UA})
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
        data = resp.read()
        if data[:2] == b"\x1f\x8b":
            data = gzip.decompress(data)
        return data.decode("utf-8", errors="replace")


def parse_inline_pipe_headers(raw_url):
    if "|" not in raw_url:
        return raw_url, "", ""
    base, extra = raw_url.split("|", 1)
    ua, ref = "", ""
    params = urllib.parse.parse_qs(extra, keep_blank_values=False)
    for k, vals in params.items():
        lk = k.strip().lower()
        val = urllib.parse.unquote(vals[0]).strip() if vals else ""
        if not val:
            continue
        if lk == "user-agent":
            ua = val
        elif lk in ("referer", "referrer"):
            ref = val
    return base.strip(), ua, ref


def parse_m3u(text):
    channels = []
    epg_url = ""
    extinf = ""
    name = ""
    ua = ""
    ref = ""

    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXTM3U"):
            if not epg_url:
                m = URL_TVG_RE.search(line)
                if m:
                    epg_url = m.group(1)[1:-1].split(",")[0].strip()
            continue
        if line.startswith("#EXTINF:"):
            extinf = line
            comma = line.rfind(",")
            name = line[comma + 1 :].strip() if comma >= 0 else "Canal"
            ua = ""
            ref = ""
            continue
        lower = line.lower()
        if lower.startswith("#extvlcopt:http-user-agent="):
            ua = line.split("=", 1)[1].strip()
            continue
        if lower.startswith("#extvlcopt:http-referrer=") or lower.startswith(
            "#extvlcopt:http-referer="
        ):
            ref = line.split("=", 1)[1].strip()
            continue
        if line.startswith("#"):
            continue

        if lower.startswith("http://") or lower.startswith("https://"):
            clean_url, pipe_ua, pipe_ref = parse_inline_pipe_headers(line)
            if not ua and pipe_ua:
                ua = pipe_ua
            if not ref and pipe_ref:
                ref = pipe_ref
            if clean_url.startswith(("http://", "https://")) and extinf:
                channels.append(
                    {
                        "extinf": extinf,
                        "name": name,
                        "url": clean_url,
                        "ua": ua,
                        "ref": ref,
                    }
                )
            extinf = ""
            name = ""
            ua = ""
            ref = ""
    return epg_url, channels


def build_headers(ua, ref, extra=None):
    headers = {"User-Agent": ua or DEFAULT_UA}
    if ref:
        headers["Referer"] = ref
    if extra:
        headers.update(extra)
    return headers


def decode_chunk(raw):
    if raw[:2] == b"\x1f\x8b":
        try:
            raw = gzip.decompress(raw)
        except Exception:
            pass
    return raw.decode("utf-8", errors="ignore")


def probe_segment(seg_url, ua, ref, timeout):
    req = urllib.request.Request(
        seg_url, headers=build_headers(ua, ref, {"Range": "bytes=0-63"})
    )
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
        if resp.status not in (200, 206):
            return False
        data = resp.read(64)
        return len(data) > 0


def find_first_variant_url(playlist_text, base_url):
    waiting_uri = False
    for raw in playlist_text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-STREAM-INF"):
            waiting_uri = True
            continue
        if line.startswith("#"):
            continue
        if waiting_uri:
            return urllib.parse.urljoin(base_url, line)
    return ""


def find_first_segment_url(playlist_text, base_url):
    waiting_uri = False
    for raw in playlist_text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXTINF:"):
            waiting_uri = True
            continue
        if line.startswith("#"):
            continue
        if waiting_uri:
            return urllib.parse.urljoin(base_url, line)
    return ""


def check_stream(url, ua, ref, timeout):
    req = urllib.request.Request(url, headers=build_headers(ua, ref))
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
        if not (200 <= resp.status < 300):
            return False
        final_url = resp.geturl()
        ct = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        raw = resp.read(65536)
        if not raw:
            return False
        text = decode_chunk(raw)
        stripped = text.lstrip("\ufeff \t\r\n")

        if stripped.startswith("#EXTM3U"):
            has_hls_tag = (
                "#EXT-X-STREAM-INF" in text
                or "#EXTINF:" in text
                or "#EXT-X-TARGETDURATION" in text
                or "#EXT-X-MEDIA:" in text
            )
            if not has_hls_tag:
                return False

            if "#EXT-X-STREAM-INF" in text:
                variant_url = find_first_variant_url(text, final_url)
                if not variant_url:
                    return False
                v_req = urllib.request.Request(
                    variant_url, headers=build_headers(ua, ref)
                )
                with urllib.request.urlopen(
                    v_req, timeout=timeout, context=SSL_CTX
                ) as v_resp:
                    if not (200 <= v_resp.status < 300):
                        return False
                    v_final = v_resp.geturl()
                    v_text = decode_chunk(v_resp.read(65536))
                    if "#EXTM3U" not in v_text or (
                        "#EXTINF:" not in v_text and "#EXT-X-TARGETDURATION" not in v_text
                    ):
                        return False
                    seg_url = find_first_segment_url(v_text, v_final)
                    if not seg_url:
                        return "#EXT-X-TARGETDURATION" in v_text and "#EXTINF:" not in v_text
                    return probe_segment(seg_url, ua, ref, timeout)

            if "#EXTINF:" in text:
                seg_url = find_first_segment_url(text, final_url)
                if not seg_url:
                    return False
                return probe_segment(seg_url, ua, ref, timeout)

            return "#EXT-X-TARGETDURATION" in text

        if "<MPD" in text[:1024]:
            return True

        return any(ct.startswith(prefix) for prefix in DIRECT_STREAM_CT_PREFIXES)


def verify_channel(entry, timeout):
    url = entry["url"]
    ua = entry["ua"]
    ref = entry["ref"]
    try:
        if check_stream(url, ua, ref, timeout):
            return entry, False
        return None, False
    except urllib.error.HTTPError as err:
        if err.code == 403 and not ua:
            try:
                if check_stream(url, VLC_UA, ref, timeout):
                    rescued = dict(entry)
                    rescued["ua"] = VLC_UA
                    return rescued, True
            except Exception:
                pass
        return None, False
    except Exception:
        return None, False


def resolve_dedup_country(ch):
    country = extract_country_key(ch["extinf"], ch["name"])
    if country:
        return country
    if ch.get("kind") == "free_tv_global":
        grp = strip_accents_lower(extract_group_title(ch["extinf"]))
        if grp.startswith("vod "):
            grp = grp[4:].strip()
        if grp:
            return COUNTRY_GROUP_MAP.get(grp, grp)
    return ""


def main():
    parser = argparse.ArgumentParser(description="Verify and filter IPTV M3U playlists.")
    parser.add_argument(
        "--output", default=DEFAULT_OUTPUT, help="Output M3U file path"
    )
    parser.add_argument(
        "--extend-from",
        default="",
        help="Optional already-verified M3U baseline to keep as-is and extend only with new/backup alive URLs",
    )
    parser.add_argument(
        "--workers", type=int, default=48, help="Concurrent HTTP workers"
    )
    parser.add_argument(
        "--timeout", type=float, default=4.5, help="Per-request timeout in seconds"
    )
    parser.add_argument("sources", nargs="*", help="Override M3U source URLs")
    args = parser.parse_args()

    url_to_kind = {url: kind for kind, url in SOURCE_SPECS}
    sources = args.sources if args.sources else DEFAULT_SOURCES
    source_entries = []
    for idx, src in enumerate(sources):
        kind = url_to_kind.get(src, f"custom_{idx}")
        source_entries.append((kind, src))

    started = time.time()
    kind_order = [kind for kind, _ in source_entries]
    kind_priority = {kind: idx for idx, kind in enumerate(kind_order)}
    raw_total = 0
    filtered_tags = 0
    filtered_lang = 0
    filtered_dups = 0
    epg_header = ""

    seen_urls = set()
    baseline_urls = set()
    buckets_by_key = {}
    verified = []

    def find_compatible_bucket(key, country):
        for bucket in buckets_by_key.get(key, ()):
            if not bucket["country"] or not country or bucket["country"] == country:
                return bucket
        return None

    baseline_count = 0
    if args.extend_from:
        with open(args.extend_from, encoding="utf-8") as fh:
            base_text = fh.read()
        base_epg, base_parsed = parse_m3u(base_text)
        if base_epg:
            epg_header = base_epg
        for ch in base_parsed:
            item = dict(ch)
            item["kind"] = "baseline"
            if item["url"] in seen_urls:
                continue
            seen_urls.add(item["url"])
            baseline_urls.add(item["url"])
            key = canonical_channel_key(item["name"])
            country = resolve_dedup_country(item)
            if key:
                bucket = find_compatible_bucket(key, country)
                if bucket is not None:
                    bucket["count"] += 1
                else:
                    buckets_by_key.setdefault(key, []).append({"country": country, "count": 1})
            verified.append(item)
            baseline_count += 1
        print(f"Loaded {baseline_count} baseline channels from {args.extend_from}", flush=True)

    candidates = []
    index_by_url = {}
    seq = 0

    for kind, src in source_entries:
        print(f"Fetching [{kind}] {src} ...", flush=True)
        text = fetch_text(src, timeout=30.0)
        src_epg, parsed = parse_m3u(text)
        if src_epg and not epg_header:
            epg_header = src_epg
        raw_total += len(parsed)
        for ch in parsed:
            if ch["url"] in baseline_urls:
                filtered_dups += 1
                continue
            if UNSTABLE_RE.search(ch["extinf"]):
                filtered_tags += 1
                continue

            item = dict(ch)
            item["kind"] = kind
            item["_order"] = seq
            seq += 1
            existing_idx = index_by_url.get(item["url"])
            if existing_idx is not None:
                filtered_dups += 1
                old_item = candidates[existing_idx]
                if kind_priority[kind] < kind_priority[old_item["kind"]]:
                    item["_order"] = old_item["_order"]
                    candidates[existing_idx] = item
                continue
            index_by_url[item["url"]] = len(candidates)
            candidates.append(item)

    print(
        f"Input: {raw_total} | Excluded tags: {filtered_tags} | Lang filtered: {filtered_lang} | Exact URL dups: {filtered_dups} | To test: {len(candidates)}",
        flush=True,
    )

    alive = [None] * len(candidates)
    vlc_rescued = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        future_map = {
            pool.submit(verify_channel, ch, args.timeout): idx
            for idx, ch in enumerate(candidates)
        }
        done = 0
        ok_count = 0
        for fut in concurrent.futures.as_completed(future_map):
            idx = future_map[fut]
            done += 1
            res, rescued = fut.result()
            if res is not None:
                alive[idx] = res
                ok_count += 1
                if rescued:
                    vlc_rescued += 1
            if done % 250 == 0 or done == len(candidates):
                print(
                    f"  Progress: {done}/{len(candidates)} tested ({ok_count} alive, {vlc_rescued} VLC-rescued)",
                    flush=True,
                )

    alive_entries = [ch for ch in alive if ch is not None]
    dead_count = len(candidates) - len(alive_entries)

    def stream_sort_key(ch):
        name_low = strip_accents_lower(ch["name"])
        grp_low = strip_accents_lower(extract_group_title(ch["extinf"]))
        is_mirror = 1 if MIRROR_TAG_RE.search(ch["name"]) else 0
        if "argentina" in name_low or "argentina" in grp_low or "| ar" in name_low or "(sur)" in name_low:
            region_score = 0
        elif "latam" in name_low or "latin america" in name_low or "en espanol" in name_low:
            region_score = 1
        elif "chile" in name_low or "chile" in grp_low or "| cl" in name_low:
            region_score = 2
        else:
            region_score = 3
        if "1080p" in name_low or "fhd" in name_low:
            quality_score = 0
        elif "720p" in name_low or re.search(r"\bhd\b", name_low):
            quality_score = 1
        else:
            quality_score = 2
        return (is_mirror, region_score, quality_score, ch["_order"])

    primary_counts = {kind: 0 for kind in kind_order}
    backup_counts = {kind: 0 for kind in kind_order}
    post_dedup = 0

    for kind in kind_order:
        batch = [ch for ch in alive_entries if ch["kind"] == kind]
        if kind in ("tnt_serie_sv", "iptv_sv_alt"):
            batch.sort(key=stream_sort_key)
        for ch in batch:
            if ch["url"] in seen_urls:
                post_dedup += 1
                continue
            key = canonical_channel_key(ch["name"])
            country = resolve_dedup_country(ch)

            bucket = find_compatible_bucket(key, country) if key else None
            if bucket is not None:
                if bucket["count"] < 4:
                    cleaned_entry = dict(ch)
                    cleaned_entry["extinf"] = strip_mirror_suffix_in_extinf(ch["extinf"])
                    seen_urls.add(cleaned_entry["url"])
                    bucket["count"] += 1
                    verified.append(cleaned_entry)
                    backup_counts[kind] += 1
                else:
                    post_dedup += 1
                continue

            entry = dict(ch)
            entry["extinf"] = strip_mirror_suffix_in_extinf(ch["extinf"])
            seen_urls.add(entry["url"])
            if key:
                buckets_by_key.setdefault(key, []).append({"country": country, "count": 1})
            verified.append(entry)
            primary_counts[kind] += 1

    ar_py_count = sum(
        1
        for ch in verified
        if ".ar@" in ch["extinf"].lower()
        or ".py@" in ch["extinf"].lower()
        or "argentina" in ch["extinf"].lower()
        or "paraguay" in ch["extinf"].lower()
    )

    out_dir = os.path.dirname(os.path.abspath(args.output))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(args.output, "w", encoding="utf-8", newline="\n") as fh:
        if epg_header:
            fh.write(f'#EXTM3U url-tvg="{epg_header}"\n')
        else:
            fh.write("#EXTM3U\n")
        for ch in verified:
            fh.write(ch["extinf"] + "\n")
            if ch["ua"]:
                fh.write(f"#EXTVLCOPT:http-user-agent={ch['ua']}\n")
            if ch["ref"]:
                fh.write(f"#EXTVLCOPT:http-referrer={ch['ref']}\n")
            fh.write(ch["url"] + "\n")

    elapsed = time.time() - started
    breakdown = ", ".join(
        f"{kind}={primary_counts[kind]}+{backup_counts[kind]}b" for kind in kind_order
    )
    print(
        f"Done in {elapsed:.1f}s -> {args.output}\n"
        f"Summary: baseline={baseline_count}, input={raw_total}, excluded_tags={filtered_tags}, lang_filtered={filtered_lang}, "
        f"url_dups={filtered_dups}, tested={len(candidates)}, alive_raw={len(alive_entries)}, "
        f"dead={dead_count}, post_dedup={post_dedup}, written={len(verified)}, "
        f"vlc_rescued={vlc_rescued}, ar_py={ar_py_count}\n"
        f"Breakdown: {breakdown}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
