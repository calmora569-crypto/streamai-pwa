#!/usr/bin/env python3
"""
StreamAI PWA Backend Server
Zero-API-key YouTube search, ad-free direct stream proxy, captions, and free AI assistant.
"""

from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse, parse_qs, quote, unquote, urljoin
import urllib.request
import urllib.error
import http.client
import queue
import json
import os
import re
import shutil
import threading
import time
import base64
import hashlib
import hmac
import html as html_lib
import http.cookies
import io
import ipaddress
import secrets
import socket
import tempfile
import zipfile
import asyncio
import yt_dlp
try:
    import edge_tts
except ImportError:
    edge_tts = None

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(BASE_DIR, "public")
GUARD_DIR = os.path.join(BASE_DIR, "data", "guard")
GUARD_USERS_DIR = os.path.join(GUARD_DIR, "users")
GUARD_CAPTURES_DIR = os.path.join(GUARD_DIR, "captures")
GUARD_SECRET_FILE = os.path.join(GUARD_DIR, ".secret")
PORT = int(os.environ.get("PORT", "8765"))

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# Thread-safe in-memory caches
_CACHE_LOCK = threading.Lock()
_GUARD_LOCK = threading.Lock()
_VIDEO_CACHE = {}       # video_id -> {timestamp, data}
_URL_INDEX = {}         # u_<hash> -> original public URL
_SEARCH_CACHE = {}      # query -> {timestamp, results}
_AI_MODEL_COOLDOWN = {} # model_key -> unix_timestamp_until_ready
_AI_RR_INDEX = 0

VIDEO_TTL = 1800        # 30 minutes
SEARCH_TTL = 300        # 5 minutes

# Free, no-API-key AI provider pool (tested & auto-failover, fastest-first)
DEVTOOLBOX_ENDPOINT = "https://devtoolbox-api.devtoolbox-api.workers.dev/ai/generate"
POLLINATIONS_ENDPOINT = "https://text.pollinations.ai/openai"
MLVOCA_ENDPOINT = "https://mlvoca.com/api/generate"
OVH_ENDPOINT = "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions"
OVH_MODELS = [
    "Meta-Llama-3_3-70B-Instruct",
    "Mistral-Small-3.2-24B-Instruct-2506",
    "gemma-4-26b-a4b",
    "Qwen3.5-9B",
    "Qwen3.6-27B",
]

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".vtt": "text/vtt; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
}


def format_ts(seconds):
    try:
        s = max(0, int(float(seconds)))
    except (TypeError, ValueError):
        return "00:00"
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    if h > 0:
        return f"{h}:{m:02d}:{sec:02d}"
    return f"{m:02d}:{sec:02d}"


def format_views(count):
    if count is None:
        return ""
    try:
        n = int(count)
    except (TypeError, ValueError):
        return str(count)
    if n >= 1_000_000_000:
        return f"{n / 1_000_000_000:.1f}B views"
    if n >= 1_000_000:
        return f"{n / 1_000_000:.1f}M views"
    if n >= 1_000:
        return f"{n / 1_000:.1f}K views"
    return f"{n} views"


def extract_json_object(text, marker):
    idx = text.find(marker)
    if idx == -1:
        return None
    start = text.find("{", idx)
    if start == -1:
        return None
    depth = 0
    in_str = False
    escape = False
    for i in range(start, len(text)):
        ch = text[i]
        if escape:
            escape = False
            continue
        if ch == "\\" and in_str:
            escape = True
            continue
        if ch == '"':
            in_str = not in_str
            continue
        if not in_str:
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[start : i + 1])
                    except json.JSONDecodeError:
                        return None
    return None


def _runs_text(obj):
    if not obj:
        return ""
    if "simpleText" in obj:
        return obj["simpleText"]
    if "runs" in obj:
        return "".join(r.get("text", "") for r in obj["runs"])
    return ""


def _walk_renderers(node, target_key, out):
    if isinstance(node, dict):
        if target_key in node and isinstance(node[target_key], dict):
            out.append(node[target_key])
        for v in node.values():
            _walk_renderers(v, target_key, out)
    elif isinstance(node, list):
        for item in node:
            _walk_renderers(item, target_key, out)


def _parse_video_renderer(vr):
    vid = vr.get("videoId")
    if not vid:
        return None
    title = _runs_text(vr.get("title"))
    if not title:
        return None
    channel = _runs_text(vr.get("ownerText")) or _runs_text(vr.get("longBylineText")) or _runs_text(vr.get("shortBylineText"))
    duration = _runs_text(vr.get("lengthText"))
    if not duration:
        # Check badges for LIVE
        for b in vr.get("badges", []):
            label = b.get("metadataBadgeRenderer", {}).get("label", "")
            if "LIVE" in label.upper():
                duration = "LIVE"
                break
    views = _runs_text(vr.get("shortViewCountText")) or _runs_text(vr.get("viewCountText"))
    published = _runs_text(vr.get("publishedTimeText"))

    thumbs = vr.get("thumbnail", {}).get("thumbnails", [])
    thumb = thumbs[-1]["url"] if thumbs else f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    if thumb.startswith("//"):
        thumb = "https:" + thumb

    avatar_thumbs = (
        vr.get("channelThumbnailSupportedRenderers", {})
        .get("channelThumbnailWithLinkRenderer", {})
        .get("thumbnail", {})
        .get("thumbnails", [])
    )
    avatar = avatar_thumbs[-1]["url"] if avatar_thumbs else ""

    return {
        "id": vid,
        "title": title,
        "channel": channel or "YouTube",
        "duration": duration or "",
        "views": views or "",
        "published": published or "",
        "thumbnail": thumb,
        "avatar": avatar,
    }


def youtube_search(query, limit=24):
    cache_key = f"search:{query.strip().lower()}"
    now = time.time()
    with _CACHE_LOCK:
        cached = _SEARCH_CACHE.get(cache_key)
        if cached and (now - cached["timestamp"]) < SEARCH_TTL:
            return cached["results"]

    results = []
    seen = set()
    try:
        url = f"https://www.youtube.com/results?search_query={quote(query)}&sp=EgIQAQ%253D%253D"
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
            },
        )
        raw_html = urllib.request.urlopen(req, timeout=12).read().decode("utf-8", "ignore")
        data = extract_json_object(raw_html, "var ytInitialData =") or extract_json_object(raw_html, "ytInitialData =")
        if data:
            renderers = []
            _walk_renderers(data, "videoRenderer", renderers)
            for vr in renderers:
                parsed = _parse_video_renderer(vr)
                if parsed and parsed["id"] not in seen:
                    seen.add(parsed["id"])
                    results.append(parsed)
                    if len(results) >= limit:
                        break
    except Exception:
        pass

    # Fallback to yt-dlp flat search if HTML scrape yielded nothing
    if not results:
        try:
            opts = {
                "quiet": True,
                "no_warnings": True,
                "extract_flat": True,
                "skip_download": True,
            }
            info = yt_dlp.YoutubeDL(opts).extract_info(f"ytsearch{limit}:{query}", download=False)
            for entry in info.get("entries", []):
                vid = entry.get("id")
                if not vid or vid in seen:
                    continue
                seen.add(vid)
                dur = format_ts(entry.get("duration")) if entry.get("duration") else ""
                results.append(
                    {
                        "id": vid,
                        "title": entry.get("title") or "Untitled Video",
                        "channel": entry.get("channel") or entry.get("uploader") or "YouTube",
                        "duration": dur,
                        "views": format_views(entry.get("view_count")),
                        "published": "",
                        "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                        "avatar": "",
                    }
                )
        except Exception:
            pass

    if results:
        with _CACHE_LOCK:
            _SEARCH_CACHE[cache_key] = {"timestamp": now, "results": results}
    return results


def fetch_related_videos(video_id, fallback_title="", limit=14):
    results = []
    seen = {video_id}
    try:
        req = urllib.request.Request(
            f"https://www.youtube.com/watch?v={quote(video_id)}",
            headers={"User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.9"},
        )
        raw_html = urllib.request.urlopen(req, timeout=10).read().decode("utf-8", "ignore")
        data = extract_json_object(raw_html, "var ytInitialData =") or extract_json_object(raw_html, "ytInitialData =")
        if data:
            renderers = []
            _walk_renderers(data, "compactVideoRenderer", renderers)
            if not renderers:
                _walk_renderers(data, "lockupViewModel", renderers)
            for cr in renderers:
                vid = cr.get("videoId")
                if not vid or vid in seen:
                    continue
                title = _runs_text(cr.get("title"))
                if not title:
                    continue
                seen.add(vid)
                channel = _runs_text(cr.get("longBylineText")) or _runs_text(cr.get("shortBylineText")) or "YouTube"
                duration = _runs_text(cr.get("lengthText"))
                views = _runs_text(cr.get("shortViewCountText")) or _runs_text(cr.get("viewCountText"))
                published = _runs_text(cr.get("publishedTimeText"))
                thumbs = cr.get("thumbnail", {}).get("thumbnails", [])
                thumb = thumbs[-1]["url"] if thumbs else f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
                results.append(
                    {
                        "id": vid,
                        "title": title,
                        "channel": channel,
                        "duration": duration,
                        "views": views,
                        "published": published,
                        "thumbnail": thumb,
                        "avatar": "",
                    }
                )
                if len(results) >= limit:
                    break
    except Exception:
        pass

    if len(results) < 4 and fallback_title:
        extra = youtube_search(fallback_title, limit=limit)
        for item in extra:
            if item["id"] not in seen:
                seen.add(item["id"])
                results.append(item)
                if len(results) >= limit:
                    break
    return results


def _fetch_subtitles(info):
    subs = info.get("subtitles") or {}
    auto_subs = info.get("automatic_captions") or {}
    combined_sources = []
    # Prefer human subtitles first, then auto-captions
    for src in (subs, auto_subs):
        if not src:
            continue
        for pref in ("en", "en-US", "en-GB", "hi", "hi-IN"):
            if pref in src:
                combined_sources.append((pref, src[pref]))
        for lang, tracks in src.items():
            if lang not in ("en", "en-US", "en-GB", "hi", "hi-IN"):
                combined_sources.append((lang, tracks))

    transcript_lines = []
    vtt_text = ""
    chosen_lang = ""

    for lang, tracks in combined_sources:
        json3_track = next((t for t in tracks if t.get("ext") == "json3" and t.get("url")), None)
        vtt_track = next((t for t in tracks if t.get("ext") == "vtt" and t.get("url")), None)
        if not json3_track and not vtt_track:
            continue

        if json3_track:
            try:
                raw = urllib.request.urlopen(json3_track["url"], timeout=8).read().decode("utf-8", "ignore")
                data = json.loads(raw)
                vtt_parts = ["WEBVTT\n"]
                for ev in data.get("events", []):
                    segs = ev.get("segs")
                    if not segs:
                        continue
                    text = "".join(s.get("utf8", "") for s in segs).replace("\n", " ").strip()
                    text = html_lib.unescape(re.sub(r"\s+", " ", text))
                    if not text or text == "[Music]":
                        continue
                    start_ms = ev.get("tStartMs", 0)
                    dur_ms = ev.get("dDurationMs", 3000)
                    start_s = start_ms / 1000.0
                    end_s = (start_ms + max(dur_ms, 1000)) / 1000.0
                    transcript_lines.append((start_s, text))
                    vtt_parts.append(f"\n{_vtt_time(start_s)} --> {_vtt_time(end_s)}\n{text}\n")
                if transcript_lines:
                    vtt_text = "".join(vtt_parts)
                    chosen_lang = lang
                    break
            except Exception:
                pass

        if vtt_track and not vtt_text:
            try:
                vtt_text = urllib.request.urlopen(vtt_track["url"], timeout=8).read().decode("utf-8", "ignore")
                chosen_lang = lang
                # Parse rough transcript lines from VTT
                cur_sec = 0.0
                for line in vtt_text.splitlines():
                    m = re.match(r"(\d+:)?(\d+):(\d+)\.\d+\s+-->", line.strip())
                    if m:
                        h = int(m.group(1)[:-1]) if m.group(1) else 0
                        cur_sec = h * 3600 + int(m.group(2)) * 60 + int(m.group(3))
                    elif line.strip() and not line.startswith("WEBVTT") and "-->" not in line and not line.strip().isdigit():
                        clean = re.sub(r"<[^>]+>", "", line).strip()
                        if clean:
                            transcript_lines.append((cur_sec, clean))
                if transcript_lines or vtt_text:
                    break
            except Exception:
                pass

    # Deduplicate consecutive identical caption lines (common in auto-captions)
    deduped = []
    last_txt = ""
    for sec, txt in transcript_lines:
        if txt != last_txt:
            deduped.append((sec, txt))
            last_txt = txt

    return {
        "lang": chosen_lang,
        "lines": deduped,
        "vtt": vtt_text,
    }


def _vtt_time(seconds):
    ms = int(round((seconds % 1) * 1000))
    total = int(seconds)
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def _detect_js_runtimes():
    runtimes = {}
    qjs = shutil.which("qjs") or ("/data/data/com.termux/files/usr/bin/qjs" if os.path.exists("/data/data/com.termux/files/usr/bin/qjs") else None)
    if qjs:
        runtimes["quickjs"] = {"path": qjs}
    node = shutil.which("node")
    if node:
        runtimes["node"] = {"path": node}
    deno = shutil.which("deno")
    if deno:
        runtimes["deno"] = {"path": deno}
    return runtimes


JS_RUNTIMES = _detect_js_runtimes()

_COOKIE_CACHE_LOCK = threading.Lock()
_RESOLVED_COOKIE_FILE = None


def _get_ytdlp_cookiefile():
    global _RESOLVED_COOKIE_FILE
    with _COOKIE_CACHE_LOCK:
        if _RESOLVED_COOKIE_FILE and os.path.isfile(_RESOLVED_COOKIE_FILE):
            return _RESOLVED_COOKIE_FILE
        explicit = (os.environ.get("YOUTUBE_COOKIES_FILE") or os.environ.get("YTDLP_COOKIES_FILE") or "").strip()
        if explicit and os.path.isfile(explicit):
            _RESOLVED_COOKIE_FILE = explicit
            return explicit
        raw_txt = (os.environ.get("YOUTUBE_COOKIES") or os.environ.get("YTDLP_COOKIES") or "").strip()
        b64_txt = (os.environ.get("YOUTUBE_COOKIES_B64") or os.environ.get("YTDLP_COOKIES_B64") or "").strip()
        if b64_txt and not raw_txt:
            try:
                raw_txt = base64.b64decode(b64_txt).decode("utf-8", "ignore").strip()
            except Exception:
                raw_txt = ""
        if raw_txt:
            for cand_dir in (tempfile.gettempdir(), BASE_DIR):
                target = os.path.join(cand_dir, "streamai_yt_cookies.txt")
                try:
                    with open(target, "w", encoding="utf-8") as f:
                        f.write(raw_txt + ("\n" if not raw_txt.endswith("\n") else ""))
                    try:
                        os.chmod(target, 0o600)
                    except OSError:
                        pass
                    _RESOLVED_COOKIE_FILE = target
                    return target
                except OSError:
                    continue
        return None


def _ytdlp_base_opts(extra=None):
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "force_ipv4": True,
        "noplaylist": True,
        "retries": 1,
        "extractor_retries": 1,
        "socket_timeout": 10,
    }
    cookiefile = _get_ytdlp_cookiefile()
    if cookiefile:
        opts["cookiefile"] = cookiefile
    proxy = (os.environ.get("YOUTUBE_PROXY") or os.environ.get("YTDLP_PROXY") or "").strip()
    if proxy:
        opts["proxy"] = proxy
    if extra:
        opts.update(extra)
    return opts


def _fallback_oembed_details(video_id, reason=""):
    title = "YouTube Video"
    channel = "YouTube"
    thumb = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
    try:
        oembed_url = f"https://www.youtube.com/oembed?url={quote('https://www.youtube.com/watch?v=' + video_id)}&format=json"
        req = urllib.request.Request(oembed_url, headers={"User-Agent": USER_AGENT})
        data = json.loads(urllib.request.urlopen(req, timeout=6).read().decode("utf-8", "ignore"))
        title = data.get("title") or title
        channel = data.get("author_name") or channel
        thumb = data.get("thumbnail_url") or thumb
    except Exception:
        pass
    related = []
    try:
        related = fetch_related_videos(video_id, fallback_title=title)
    except Exception:
        pass
    return {
        "id": video_id,
        "title": title,
        "channel": channel,
        "channel_url": "",
        "duration": 0,
        "duration_str": "",
        "views": "",
        "like_count": None,
        "upload_date": "",
        "description": "Direct stream unavailable from cloud IP; playing via Clean Embed.",
        "thumbnail": thumb,
        "chapters": [],
        "has_direct_stream": False,
        "qualities": [],
        "download_options": [],
        "default_quality": "",
        "stream_quality": "Embed",
        "stream_map": {},
        "is_external_url": False,
        "fallback_embed": True,
        "fallback_reason": reason[:160] if reason else "",
        "has_captions": False,
        "caption_lang": "",
        "transcript_lines": [],
        "vtt": "",
        "related": related,
        "extras_ready": True,
    }


def _select_quality_streams(info):
    """Build quality map: combined progressive 360p plus H.264/MP4 HD dual-track options."""
    formats = [f for f in info.get("formats", []) if f.get("url") and f.get("protocol", "").startswith("http")]

    # Combined progressive formats (video + audio in one stream)
    combined = [
        f for f in formats
        if f.get("vcodec") != "none" and f.get("acodec") != "none"
    ]
    combined.sort(key=lambda f: (1 if f.get("ext") == "mp4" else 0, f.get("height") or 0, f.get("tbr") or 0))

    # Best M4A audio stream for dual-track HD playback
    audio_only = [
        f for f in formats
        if f.get("vcodec") == "none" and f.get("acodec") not in (None, "none")
    ]
    audio_only.sort(key=lambda f: (1 if f.get("ext") == "m4a" else 0, 1 if "mp4a" in (f.get("acodec") or "") else 0, f.get("abr") or 0))
    best_audio = audio_only[-1] if audio_only else None

    stream_map = {}
    qualities = []

    if combined:
        seen_comb_h = {}
        for f in combined:
            h_val = str(f.get("height") or 360)
            seen_comb_h[h_val] = f
        for h_val, f in seen_comb_h.items():
            ext = f.get("ext") or "mp4"
            stream_map[h_val] = {
                "url": f["url"],
                "headers": f.get("http_headers", {}),
                "mime": "video/mp4" if ext == "mp4" else ("video/webm" if ext == "webm" else "application/octet-stream"),
                "ext": ext,
            }
            qualities.append({"label": f"{h_val}p" + (" HD" if int(h_val) >= 720 else ""), "value": h_val, "dual": False})
        best_c = combined[-1]
        stream_map["auto"] = stream_map[str(best_c.get("height") or 360)]
    elif info.get("url") and str(info.get("url")).startswith("http"):
        ext = info.get("ext") or "mp4"
        stream_map["360"] = {
            "url": info["url"],
            "headers": info.get("http_headers", {}),
            "mime": "video/mp4" if ext == "mp4" else "video/webm",
            "ext": ext,
        }
        stream_map["auto"] = stream_map["360"]
        qualities.append({"label": "Direct", "value": "360", "dual": False})

    if best_audio:
        a_ext = best_audio.get("ext") or "m4a"
        stream_map["audio"] = {
            "url": best_audio["url"],
            "headers": best_audio.get("http_headers", {}),
            "mime": "audio/mp4" if a_ext == "m4a" else "audio/webm",
            "ext": a_ext,
        }

        # Pick best H.264 MP4 video-only format per resolution
        video_only = [
            f for f in formats
            if f.get("vcodec") not in (None, "none") and f.get("acodec") in (None, "none")
            and f.get("height") in (144, 240, 360, 480, 720, 1080)
        ]
        by_height = {}
        for f in video_only:
            h = f.get("height")
            score = (
                1 if f.get("ext") == "mp4" else 0,
                1 if "avc1" in (f.get("vcodec") or "") else 0,
                f.get("fps") or 30,
                f.get("tbr") or 0,
            )
            if h not in by_height or score > by_height[h][0]:
                by_height[h] = (score, f)

        for h in sorted(by_height.keys(), reverse=True):
            h_str = str(h)
            if h_str in stream_map:
                continue
            fmt = by_height[h][1]
            v_ext = fmt.get("ext") or "mp4"
            stream_map[h_str] = {
                "url": fmt["url"],
                "headers": fmt.get("http_headers", {}),
                "mime": "video/mp4" if v_ext == "mp4" else "video/webm",
                "ext": v_ext,
            }
            qualities.append({"label": f"{h}p" + (" HD" if h >= 720 else ""), "value": h_str, "dual": True})

    # Sort qualities descending by resolution (1080p -> 720p -> 480p -> 360p -> 240p -> 144p)
    qualities.sort(key=lambda q: int(q["value"]) if q["value"].isdigit() else 0, reverse=True)
    if "auto" not in stream_map and qualities:
        pref = next((q["value"] for q in qualities if q["value"] == "360"), qualities[0]["value"])
        stream_map["auto"] = stream_map[pref]
    return qualities, stream_map


def _build_download_options(qualities, stream_map):
    opts = []
    for q in qualities:
        entry = stream_map.get(q["value"]) or {}
        ext = entry.get("ext", "mp4")
        if not q.get("dual"):
            opts.append({
                "q": q["value"],
                "label": f"{q['label']} (Video + Audio • {ext.upper()})",
                "ext": ext,
                "hasAudio": True,
            })
        else:
            opts.append({
                "q": q["value"],
                "label": f"{q['label']} (Video Only • No Audio)",
                "ext": ext,
                "hasAudio": False,
            })
    if "audio" in stream_map:
        a_ext = stream_map["audio"].get("ext", "m4a")
        opts.append({
            "q": "audio",
            "label": f"Audio Only ({a_ext.upper()})",
            "ext": a_ext,
            "hasAudio": True,
        })
    return opts


_INFLIGHT_LOCKS = {}
_EXTRA_EVENTS = {}
_PREFETCH_INFLIGHT = set()
_PREFETCH_POOL = ThreadPoolExecutor(max_workers=2)
_CONN_POOL_LOCK = threading.Lock()
_CONN_POOL = {}  # (scheme, host, port) -> [(conn, last_used), ...]


def _acquire_upstream_conn(scheme, host, port, timeout=18):
    key = (scheme, host, port)
    now = time.time()
    with _CONN_POOL_LOCK:
        bucket = _CONN_POOL.get(key)
        while bucket:
            conn, ts = bucket.pop()
            if (now - ts) < 45 and getattr(conn, "sock", None) is not None:
                conn.timeout = timeout
                return conn
            try:
                conn.close()
            except Exception:
                pass
    if scheme == "https":
        return http.client.HTTPSConnection(host, port, timeout=timeout)
    return http.client.HTTPConnection(host, port, timeout=timeout)


def _release_upstream_conn(scheme, host, port, conn, reusable=True):
    if not conn:
        return
    if not reusable or getattr(conn, "sock", None) is None:
        try:
            conn.close()
        except Exception:
            pass
        return
    key = (scheme, host, port)
    with _CONN_POOL_LOCK:
        bucket = _CONN_POOL.setdefault(key, [])
        if len(bucket) < 8:
            bucket.append((conn, time.time()))
            return
    try:
        conn.close()
    except Exception:
        pass


def _open_keepalive_stream(stream_url, req_headers, timeout=18):
    cur_url = stream_url
    for _ in range(4):
        parsed = urlparse(cur_url)
        scheme = (parsed.scheme or "https").lower()
        host = parsed.hostname
        port = parsed.port or (443 if scheme == "https" else 80)
        path_q = parsed.path or "/"
        if parsed.query:
            path_q += "?" + parsed.query

        send_hdrs = {k: v for k, v in (req_headers or {}).items()}
        send_hdrs["Connection"] = "keep-alive"

        for retry in range(2):
            conn = _acquire_upstream_conn(scheme, host, port, timeout=timeout)
            try:
                conn.request("GET", path_q, headers=send_hdrs)
                resp = conn.getresponse()
                if resp.status in (301, 302, 303, 307, 308):
                    loc = resp.getheader("Location")
                    resp.read()
                    _release_upstream_conn(scheme, host, port, conn, reusable=(resp.getheader("Connection", "").lower() != "close"))
                    if not loc:
                        raise urllib.error.HTTPError(cur_url, resp.status, resp.reason, resp.headers, None)
                    cur_url = urljoin(cur_url, loc)
                    break
                return conn, resp, (scheme, host, port)
            except (http.client.HTTPException, OSError, TimeoutError):
                try:
                    conn.close()
                except Exception:
                    pass
                if retry == 1:
                    raise
    raise RuntimeError("Too many stream redirects")


def _get_video_lock(video_id):
    with _CACHE_LOCK:
        lk = _INFLIGHT_LOCKS.get(video_id)
        if lk is None:
            lk = threading.Lock()
            _INFLIGHT_LOCKS[video_id] = lk
        return lk


def _schedule_prefetch(video_ids):
    for vid in (video_ids or [])[:3]:
        if not re.match(r"^[A-Za-z0-9_-]{6,20}$", vid):
            continue
        with _CACHE_LOCK:
            cached = _VIDEO_CACHE.get(vid)
            if cached and (time.time() - cached["timestamp"]) < VIDEO_TTL:
                continue
            if vid in _PREFETCH_INFLIGHT:
                continue
            _PREFETCH_INFLIGHT.add(vid)

        def _worker(target_id):
            try:
                get_video_details(target_id, fast=True)
            except Exception:
                pass
            finally:
                with _CACHE_LOCK:
                    _PREFETCH_INFLIGHT.discard(target_id)

        _PREFETCH_POOL.submit(_worker, vid)


def get_video_details(video_id, force_refresh=False, fast=False):
    if video_id.startswith("u_"):
        with _CACHE_LOCK:
            orig_url = _URL_INDEX.get(video_id)
        if orig_url:
            return open_video_url(orig_url, force_refresh=force_refresh)
        with _CACHE_LOCK:
            cached = _VIDEO_CACHE.get(video_id)
            if cached:
                return cached["data"]
        raise RuntimeError("External URL session expired. Please paste the video URL again.")

    now = time.time()
    if not force_refresh:
        with _CACHE_LOCK:
            cached = _VIDEO_CACHE.get(video_id)
            if cached and (now - cached["timestamp"]) < VIDEO_TTL:
                data = cached["data"]
                ev = _EXTRA_EVENTS.get(video_id)
            else:
                data = None
                ev = None
        if data is not None:
            if not fast and not data.get("extras_ready") and ev is not None:
                ev.wait(timeout=10)
                with _CACHE_LOCK:
                    c2 = _VIDEO_CACHE.get(video_id)
                    if c2:
                        return c2["data"]
            return data

    with _get_video_lock(video_id):
        now = time.time()
        if not force_refresh:
            with _CACHE_LOCK:
                cached = _VIDEO_CACHE.get(video_id)
                if cached and (now - cached["timestamp"]) < VIDEO_TTL:
                    return cached["data"]

        url = f"https://www.youtube.com/watch?v={video_id}"
        and_box = {}
        qjs_box = {}
        last_err = ""
        has_cookies = bool(_get_ytdlp_cookiefile())

        # Multi-client cascade designed for both home/mobile IPs and cloud hosts (Render)
        attempts = []
        if has_cookies:
            attempts.append({
                "js_runtimes": JS_RUNTIMES,
                "ignore_no_formats_error": True,
                "extractor_args": {"youtube": {"player_client": ["web", "mweb", "android"]}},
            })
        else:
            attempts.append({
                "extractor_args": {"youtube": {"player_client": ["android", "android_vr"]}},
            })
            if JS_RUNTIMES:
                attempts.append({
                    "ignore_no_formats_error": True,
                    "js_runtimes": JS_RUNTIMES,
                    "remote_components": ["ejs:github"],
                    "extractor_args": {"youtube": {"player_client": ["tv_simply", "tv", "mweb", "web_safari"]}},
                })
            attempts.append({
                "extractor_args": {"youtube": {"player_client": ["ios", "web_embedded"]}},
            })

        info = None
        for idx, extra_opts in enumerate(attempts):
            try:
                res = yt_dlp.YoutubeDL(_ytdlp_base_opts(extra_opts)).extract_info(url, download=False)
                if res:
                    test_q, _ = _select_quality_streams(res)
                    if test_q:
                        info = res
                        if "js_runtimes" in extra_opts:
                            qjs_box["info"] = res
                        else:
                            and_box["info"] = res
                        break
                    if not info:
                        info = res
            except Exception as e:
                last_err = str(e)

        if not info:
            # Never crash /api/video on datacenter IP blocks: return clean Embed metadata cleanly
            fb_data = _fallback_oembed_details(video_id, reason=last_err)
            with _CACHE_LOCK:
                _VIDEO_CACHE[video_id] = {"timestamp": time.time() - (VIDEO_TTL - 120), "data": fb_data}
            return fb_data

        qualities, stream_map = _select_quality_streams(info)

        default_q = next(
            (q["value"] for q in qualities if not q["dual"]),
            next((q["value"] for q in qualities if q["value"] == "360"), qualities[0]["value"] if qualities else ""),
        )

        title = info.get("title") or "YouTube Video"
        chapters = [
            {"title": c.get("title", ""), "start": int(c.get("start_time", 0)), "time_str": format_ts(c.get("start_time", 0))}
            for c in (info.get("chapters") or [])
        ]

        data = {
            "id": video_id,
            "title": title,
            "channel": info.get("channel") or info.get("uploader") or "YouTube",
            "channel_url": info.get("channel_url") or "",
            "duration": info.get("duration") or 0,
            "duration_str": format_ts(info.get("duration") or 0),
            "views": format_views(info.get("view_count")),
            "like_count": info.get("like_count"),
            "upload_date": info.get("upload_date") or "",
            "description": info.get("description") or "",
            "thumbnail": info.get("thumbnail") or f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
            "chapters": chapters,
            "has_direct_stream": bool(qualities),
            "qualities": qualities,
            "download_options": _build_download_options(qualities, stream_map),
            "default_quality": default_q,
            "stream_quality": f"{default_q}p" if default_q else "Embed",
            "stream_map": stream_map,
            "is_external_url": False,
            "has_captions": False,
            "caption_lang": "",
            "transcript_lines": [],
            "vtt": "",
            "related": [],
            "extras_ready": False,
        }

        extras_ev = threading.Event()
        with _CACHE_LOCK:
            _VIDEO_CACHE[video_id] = {"timestamp": time.time(), "data": data}
            _EXTRA_EVENTS[video_id] = extras_ev

        def _populate_extras():
            try:
                # Upgrade HD qualities (720p/1080p) + subtitles + related in background AFTER initial stream started
                if not qjs_box.get("info") and JS_RUNTIMES:
                    try:
                        opts_q = _ytdlp_base_opts({
                            "socket_timeout": 12,
                            "ignore_no_formats_error": True,
                            "js_runtimes": JS_RUNTIMES,
                        })
                        qjs_box["info"] = yt_dlp.YoutubeDL(opts_q).extract_info(url, download=False)
                    except Exception:
                        pass
                full_info = qjs_box.get("info") or info
                sub_box = {}
                rel_box = {}

                def _t_subs():
                    sub_box["val"] = _fetch_subtitles(full_info)

                def _t_rel():
                    rel_box["val"] = fetch_related_videos(video_id, fallback_title=full_info.get("title") or title)

                ts1 = threading.Thread(target=_t_subs, daemon=True)
                tr2 = threading.Thread(target=_t_rel, daemon=True)
                ts1.start()
                tr2.start()
                ts1.join(timeout=10)
                tr2.join(timeout=10)

                sub_data = sub_box.get("val") or {"lang": "", "lines": [], "vtt": ""}
                related = rel_box.get("val") or []

                new_q, new_map = qualities, stream_map
                if qjs_box.get("info") and qjs_box.get("info") is not info:
                    hq, hmap = _select_quality_streams(qjs_box["info"])
                    # Keep android combined 360p stream for instant playback
                    for qitem in qualities:
                        if not qitem.get("dual") and qitem["value"] in stream_map:
                            val = qitem["value"]
                            hmap[val] = stream_map[val]
                            hmap["auto"] = stream_map[val]
                            hq = [x for x in hq if x["value"] != val]
                            hq.append(qitem)
                    hq.sort(key=lambda q: int(q["value"]) if q["value"].isdigit() else 0, reverse=True)
                    new_q, new_map = hq, hmap

                full_chapters = [
                    {"title": c.get("title", ""), "start": int(c.get("start_time", 0)), "time_str": format_ts(c.get("start_time", 0))}
                    for c in (full_info.get("chapters") or [])
                ] or chapters

                with _CACHE_LOCK:
                    cur = _VIDEO_CACHE.get(video_id, {}).get("data")
                    if cur:
                        cur["qualities"] = new_q
                        cur["stream_map"] = new_map
                        cur["has_direct_stream"] = bool(new_q)
                        cur["download_options"] = _build_download_options(new_q, new_map)
                        cur["chapters"] = full_chapters
                        if full_info.get("description") and len(full_info.get("description", "")) > len(cur.get("description", "")):
                            cur["description"] = full_info.get("description", "")
                        cur["has_captions"] = bool(sub_data["lines"] or sub_data["vtt"])
                        cur["caption_lang"] = sub_data["lang"]
                        cur["transcript_lines"] = sub_data["lines"]
                        cur["vtt"] = sub_data["vtt"]
                        cur["related"] = related
                        cur["extras_ready"] = True
            except Exception:
                with _CACHE_LOCK:
                    cur = _VIDEO_CACHE.get(video_id, {}).get("data")
                    if cur:
                        cur["extras_ready"] = True
            finally:
                extras_ev.set()

        ext_thread = threading.Thread(target=_populate_extras, daemon=True)
        ext_thread.start()

        if not fast:
            extras_ev.wait(timeout=10)
            with _CACHE_LOCK:
                c_final = _VIDEO_CACHE.get(video_id)
                if c_final:
                    return c_final["data"]

        return data


def _validate_public_url(raw_url):
    u = (raw_url or "").strip()
    if not u:
        raise ValueError("Missing video URL")
    if not u.startswith(("http://", "https://")):
        raise ValueError("URL must start with http:// or https://")
    parsed = urlparse(u)
    host = parsed.hostname
    if not host:
        raise ValueError("Invalid URL hostname")
    if host.lower() in ("localhost", "ip6-localhost"):
        raise ValueError("Localhost URLs are not allowed")
    try:
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
                raise ValueError("Private network URLs are not allowed")
    except ValueError:
        raise
    except Exception:
        raise ValueError("Could not resolve URL hostname")
    return u


def _extract_youtube_id(raw_url):
    parsed = urlparse(raw_url)
    host = (parsed.hostname or "").lower()
    if host in ("youtu.be", "www.youtu.be"):
        seg = parsed.path.strip("/").split("/")[0]
        if re.match(r"^[A-Za-z0-9_-]{6,20}$", seg):
            return seg
    if "youtube.com" in host or "youtube-nocookie.com" in host:
        qs = parse_qs(parsed.query)
        v = (qs.get("v", [""])[0] or "").strip()
        if re.match(r"^[A-Za-z0-9_-]{6,20}$", v):
            return v
        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) >= 2 and parts[0] in ("shorts", "live", "embed", "v"):
            if re.match(r"^[A-Za-z0-9_-]{6,20}$", parts[1]):
                return parts[1]
    return None


def open_video_url(raw_url, force_refresh=False):
    clean_url = _validate_public_url(raw_url)
    yt_id = _extract_youtube_id(clean_url)
    if yt_id:
        return get_video_details(yt_id, force_refresh=force_refresh)

    vid = "u_" + hashlib.sha1(clean_url.encode("utf-8")).hexdigest()[:12]
    with _CACHE_LOCK:
        _URL_INDEX[vid] = clean_url
        if not force_refresh:
            cached = _VIDEO_CACHE.get(vid)
            if cached and (time.time() - cached["timestamp"]) < VIDEO_TTL:
                return cached["data"]

    with _get_video_lock(vid):
        if not force_refresh:
            with _CACHE_LOCK:
                cached = _VIDEO_CACHE.get(vid)
                if cached and (time.time() - cached["timestamp"]) < VIDEO_TTL:
                    return cached["data"]

        # Direct media link shortcut (.mp4 / .webm / .m4v / .mov or Content-Type: video/*)
        path_lower = urlparse(clean_url).path.lower()
        is_direct_file = path_lower.endswith((".mp4", ".webm", ".m4v", ".mov"))
        direct_ct = ""
        if not is_direct_file:
            try:
                head_req = urllib.request.Request(clean_url, method="HEAD", headers={"User-Agent": USER_AGENT})
                head_resp = urllib.request.urlopen(head_req, timeout=6)
                direct_ct = (head_resp.headers.get("Content-Type") or "").lower()
                if direct_ct.startswith("video/"):
                    is_direct_file = True
            except Exception:
                pass

        if is_direct_file:
            ext = "webm" if ("webm" in path_lower or "webm" in direct_ct) else "mp4"
            fname = os.path.basename(urlparse(clean_url).path) or "Direct Video"
            stream_map = {
                "360": {"url": clean_url, "headers": {"User-Agent": USER_AGENT}, "mime": f"video/{ext}", "ext": ext},
                "auto": {"url": clean_url, "headers": {"User-Agent": USER_AGENT}, "mime": f"video/{ext}", "ext": ext},
            }
            qualities = [{"label": "Direct", "value": "360", "dual": False}]
            data = {
                "id": vid,
                "title": fname,
                "channel": urlparse(clean_url).hostname or "Web Video",
                "channel_url": "",
                "duration": 0,
                "duration_str": "",
                "views": "",
                "description": f"Direct video stream from {clean_url}",
                "thumbnail": "",
                "chapters": [],
                "has_direct_stream": True,
                "qualities": qualities,
                "download_options": _build_download_options(qualities, stream_map),
                "default_quality": "360",
                "stream_quality": "Direct",
                "stream_map": stream_map,
                "is_external_url": True,
                "source_url": clean_url,
                "has_captions": False,
                "caption_lang": "",
                "transcript_lines": [],
                "vtt": "",
                "related": [],
            }
            with _CACHE_LOCK:
                _VIDEO_CACHE[vid] = {"timestamp": time.time(), "data": data}
            return data

        # Generic yt-dlp extraction for Instagram, X, Facebook, Vimeo, Reddit, etc.
        opts = {
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
            "ignore_no_formats_error": True,
        }
        if JS_RUNTIMES:
            opts["js_runtimes"] = JS_RUNTIMES

        info = yt_dlp.YoutubeDL(opts).extract_info(clean_url, download=False)
        if not info:
            raise RuntimeError("Could not extract video from this URL")
        if "entries" in info and info["entries"]:
            info = next((e for e in info["entries"] if e), info)

        qualities, stream_map = _select_quality_streams(info)
        if not qualities:
            raise RuntimeError("No playable HTTP video stream found at this URL")

        default_q = next((q["value"] for q in qualities if not q["dual"]), qualities[0]["value"])
        sub_data = _fetch_subtitles(info)
        data = {
            "id": vid,
            "title": info.get("title") or urlparse(clean_url).hostname or "Web Video",
            "channel": info.get("uploader") or info.get("channel") or urlparse(clean_url).hostname or "Web",
            "channel_url": info.get("uploader_url") or "",
            "duration": info.get("duration") or 0,
            "duration_str": format_ts(info.get("duration") or 0),
            "views": format_views(info.get("view_count")),
            "description": info.get("description") or f"Source: {clean_url}",
            "thumbnail": info.get("thumbnail") or "",
            "chapters": [],
            "has_direct_stream": True,
            "qualities": qualities,
            "download_options": _build_download_options(qualities, stream_map),
            "default_quality": default_q,
            "stream_quality": f"{default_q}p" if default_q.isdigit() else default_q,
            "stream_map": stream_map,
            "is_external_url": True,
            "source_url": clean_url,
            "has_captions": bool(sub_data["lines"] or sub_data["vtt"]),
            "caption_lang": sub_data["lang"],
            "transcript_lines": sub_data["lines"],
            "vtt": sub_data["vtt"],
            "related": [],
        }
        with _CACHE_LOCK:
            _VIDEO_CACHE[vid] = {"timestamp": time.time(), "data": data}
        return data


def _build_ai_context(video_data, current_time=0):
    if not video_data:
        return "General AI mode (no specific video selected). Answer any general question helpfully."

    lines = [
        f"Title: {video_data.get('title', '')}",
        f"Channel: {video_data.get('channel', '')}",
        f"Duration: {video_data.get('duration_str', '')}",
        f"Current Playback Position: {format_ts(current_time)}",
    ]

    chapters = video_data.get("chapters") or []
    if chapters:
        ch_str = ", ".join(f"[{c['time_str']}] {c['title']}" for c in chapters[:18])
        lines.append(f"Chapters: {ch_str}")

    desc = (video_data.get("description") or "").strip()
    if desc:
        lines.append(f"Description:\n{desc[:700]}")

    t_lines = video_data.get("transcript_lines") or []
    if t_lines:
        formatted = [f"[{format_ts(sec)}] {txt}" for sec, txt in t_lines]
        full_text = "\n".join(formatted)
        if len(full_text) <= 3600:
            lines.append(f"Video Transcript:\n{full_text}")
        else:
            near_idx = 0
            for idx, (sec, _) in enumerate(t_lines):
                if sec >= current_time:
                    near_idx = idx
                    break
            intro = "\n".join(formatted[:15])
            win_start = max(15, near_idx - 18)
            win_end = min(len(formatted), near_idx + 28)
            window = "\n".join(formatted[win_start:win_end])
            lines.append(
                f"Video Transcript (Intro + around {format_ts(current_time)}):\n"
                f"{intro}\n...\n{window[:2800]}"
            )
    else:
        lines.append("Video Transcript: (Not available; answer using title, description, and your knowledge.)")

    return "\n\n".join(lines)


def _format_flat_prompt(system_prompt, clean_history):
    parts = [f"System Instructions:\n{system_prompt}\n"]
    if len(clean_history) > 1:
        parts.append("Recent Conversation:")
        for m in clean_history[:-1][-4:]:
            who = "User" if m["role"] == "user" else "Assistant"
            parts.append(f"{who}: {m['content'][:500]}")
        parts.append("")
    last_q = clean_history[-1]["content"] if clean_history else "Hello"
    parts.append(f"User Question: {last_q}\nAssistant:")
    return "\n".join(parts)


def _call_devtoolbox(system_prompt, clean_history):
    prompt = _format_flat_prompt(system_prompt, clean_history)
    payload = {"prompt": prompt[:5500], "max_tokens": 1100}
    req = urllib.request.Request(
        DEVTOOLBOX_ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
    )
    resp = urllib.request.urlopen(req, timeout=9)
    body = json.loads(resp.read().decode("utf-8", "ignore"))
    content = (body.get("response") or "").strip()
    if not content:
        raise ValueError("Empty content from DevToolBox")
    return content, body.get("model") or "llama-3.2-3b"


def _call_ovh(model, messages):
    payload = {
        "model": model,
        "messages": messages,
        "max_tokens": 550,
        "temperature": 0.6,
    }
    req = urllib.request.Request(
        OVH_ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
    )
    resp = urllib.request.urlopen(req, timeout=7)
    body = json.loads(resp.read().decode("utf-8", "ignore"))
    msg = body["choices"][0]["message"]
    content = (msg.get("content") or "").strip()
    if not content:
        raise ValueError("Empty content from OVH")
    return content


def _call_pollinations(messages):
    payload = {
        "model": "openai",
        "messages": messages,
        "private": True,
    }
    req = urllib.request.Request(
        POLLINATIONS_ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
    )
    resp = urllib.request.urlopen(req, timeout=11)
    body = json.loads(resp.read().decode("utf-8", "ignore"))
    content = (body["choices"][0]["message"].get("content") or "").strip()
    if not content:
        raise ValueError("Empty content from Pollinations")
    return content


def _call_mlvoca(system_prompt, clean_history):
    prompt = _format_flat_prompt(system_prompt, clean_history)
    payload = {"model": "tinyllama", "prompt": prompt[:3000], "stream": False}
    req = urllib.request.Request(
        MLVOCA_ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
    )
    resp = urllib.request.urlopen(req, timeout=9)
    body = json.loads(resp.read().decode("utf-8", "ignore"))
    content = (body.get("response") or "").strip()
    if not content:
        raise ValueError("Empty content from mlvoca")
    return content


def _local_transcript_fallback(user_question, video_data, current_time):
    if not video_data:
        return "Abhi free cloud AI servers busy hain aur koi video select nahi hai. Thodi der baad dubara try karein!"

    title = video_data.get("title", "this video")
    t_lines = video_data.get("transcript_lines") or []
    q_words = {w.lower() for w in re.findall(r"\w{3,}", user_question)}

    if t_lines:
        scored = []
        for sec, txt in t_lines:
            words = {w.lower() for w in re.findall(r"\w{3,}", txt)}
            overlap = len(q_words & words)
            if overlap > 0:
                scored.append((overlap, sec, txt))
        scored.sort(reverse=True)
        if scored:
            snippets = "\n".join(f"- [{format_ts(s)}] {t}" for _, s, t in scored[:5])
            return f"Video **{title}** ke transcript se relevant hisse:\n{snippets}"

        near = [f"[{format_ts(s)}] {t}" for s, t in t_lines if abs(s - current_time) <= 45][:6]
        if not near:
            near = [f"[{format_ts(s)}] {t}" for s, t in t_lines[:6]]
        return f"**{title}** ke transcript ke key lines:\n" + "\n".join(f"- {x}" for x in near)

    desc = (video_data.get("description") or "").strip()[:450]
    return f"**{title}** ({video_data.get('channel', '')})\n\n{desc or 'Cloud AI abhi busy hai, kuch seconds baad dubara poochein.'}"


def ask_ai_assistant(video_id, current_time, chat_history, video_meta_hint=None, ai_lang="auto", ai_style="concise"):
    global _AI_RR_INDEX
    video_data = None
    if video_id and video_id != "__general__":
        with _CACHE_LOCK:
            cached = _VIDEO_CACHE.get(video_id)
            if cached:
                video_data = cached["data"]
        if not video_data and video_meta_hint:
            video_data = video_meta_hint

    lang_rule = {
        "hinglish": "Always reply in natural Hinglish (Hindi written in English script).",
        "hindi": "Always reply in clear Hindi (Devanagari script).",
        "english": "Always reply in clear English.",
    }.get(ai_lang, "Reply in the same language/style as the user (Hindi, Hinglish, or English).")

    style_rule = (
        "Give a thorough, well-structured answer with bullet points."
        if ai_style == "detailed"
        else "Keep the answer concise, fast to read, and structured with short bullet points."
    )

    context_block = _build_ai_context(video_data, current_time)
    system_prompt = (
        "You are StreamAI Assistant, an intelligent AI built into the StreamAI app. "
        "Answer questions about the current video (using metadata/transcript below) OR any general topic.\n"
        "Guidelines:\n"
        f"- {lang_rule}\n"
        f"- {style_rule}\n"
        "- When referring to video moments, include clickable timestamps like [01:25].\n\n"
        f"--- CONTEXT ---\n{context_block}"
    )

    clean_history = []
    for m in (chat_history or [])[-8:]:
        role = m.get("role")
        content = (m.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            clean_history.append({"role": role, "content": content[:1500]})

    messages = [{"role": "system", "content": system_prompt}] + clean_history
    now = time.time()

    # 1. Fastest reliable free endpoint: DevToolBox Cloudflare Workers AI (~1-2.5s)
    with _CACHE_LOCK:
        dtb_ready = _AI_MODEL_COOLDOWN.get("devtoolbox", 0)
    if now >= dtb_ready:
        try:
            reply, mdl = _call_devtoolbox(system_prompt, clean_history)
            return {"reply": reply, "model": mdl, "provider": "free-cloud"}
        except urllib.error.HTTPError as e:
            if e.code in (429, 503):
                with _CACHE_LOCK:
                    _AI_MODEL_COOLDOWN["devtoolbox"] = time.time() + 25
        except Exception:
            pass

    # 2. Pollinations free endpoint
    with _CACHE_LOCK:
        poll_ready = _AI_MODEL_COOLDOWN.get("pollinations", 0)
    if now >= poll_ready:
        try:
            reply = _call_pollinations(messages)
            return {"reply": reply, "model": "pollinations", "provider": "free-cloud"}
        except urllib.error.HTTPError as e:
            if e.code in (429, 503, 402):
                with _CACHE_LOCK:
                    _AI_MODEL_COOLDOWN["pollinations"] = time.time() + 30
        except Exception:
            pass

    # 3. OVHcloud free anonymous pool (skip globally for 60s if IP rate-limited)
    with _CACHE_LOCK:
        ovh_ready = _AI_MODEL_COOLDOWN.get("ovh_global", 0)
        start_idx = _AI_RR_INDEX
        _AI_RR_INDEX = (_AI_RR_INDEX + 1) % len(OVH_MODELS)
    if now >= ovh_ready:
        ordered_models = OVH_MODELS[start_idx:] + OVH_MODELS[:start_idx]
        for model in ordered_models[:3]:
            try:
                reply = _call_ovh(model, messages)
                return {"reply": reply, "model": model, "provider": "free-cloud"}
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    with _CACHE_LOCK:
                        _AI_MODEL_COOLDOWN["ovh_global"] = time.time() + 60
                    break
                continue
            except Exception:
                continue

    # 4. Mlvoca free Ollama endpoint
    try:
        reply = _call_mlvoca(system_prompt, clean_history)
        return {"reply": reply, "model": "mlvoca", "provider": "free-cloud"}
    except Exception:
        pass

    last_q = clean_history[-1]["content"] if clean_history else ""
    return {
        "reply": _local_transcript_fallback(last_q, video_data, current_time),
        "model": "local-transcript",
        "provider": "offline-fallback",
    }


OVH_VISION_MODELS = ["qwen3-vl-30b-a3b", "gemma-4-26b-a4b"]


def _clean_search_phrase(text, max_words=10):
    s = re.sub(r"\$\$?|\\[a-zA-Z]+|[{}]", " ", text or "")
    s = re.sub(r"\s+", " ", s).strip(" \"'.,:;!?")
    words = s.split()
    return " ".join(words[:max_words])


def _parse_solver_sections(raw_text, fallback_note=""):
    text = (raw_text or "").strip()
    question = ""
    exact_query = ""
    yt_query = ""
    board_raw = ""

    m_q = re.search(r"(?mi)^\s*QUESTION:\s*(.+)$", text)
    m_e = re.search(r"(?mi)^\s*EXACT_QUERY:\s*(.+)$", text)
    m_y = re.search(r"(?mi)^\s*YOUTUBE_QUERY:\s*(.+)$", text)
    m_b = re.search(r"(?is)^\s*BOARD_STEPS:\s*\n?(.*?)(?=\n\s*SOLUTION:|\Z)", text, re.M)
    m_s = re.search(r"(?is)^\s*SOLUTION:\s*\n?(.+)\Z", text, re.M)

    if m_q:
        question = re.sub(r"\s+", " ", m_q.group(1)).strip()
    if m_e:
        exact_query = re.sub(r"\s+", " ", m_e.group(1)).strip().strip('"\'')
    if m_y:
        yt_query = re.sub(r"\s+", " ", m_y.group(1)).strip().strip('"\'')
    if m_b:
        board_raw = m_b.group(1).strip()

    if m_s:
        solution = m_s.group(1).strip()
    else:
        # Strip leading metadata tag lines cleanly when model jumps straight into ### headings
        cleaned_lines = []
        skipping_header = True
        in_board = False
        for ln in text.splitlines():
            if skipping_header and re.match(r"^\s*(?:QUESTION|EXACT_QUERY|YOUTUBE_QUERY|SOLUTION)\s*:", ln, re.I):
                in_board = False
                continue
            if skipping_header and re.match(r"^\s*BOARD_STEPS\s*:", ln, re.I):
                in_board = True
                continue
            if in_board:
                if re.match(r"^\s*#{1,4}\s+", ln):
                    in_board = False
                    skipping_header = False
                    cleaned_lines.append(ln)
                continue
            if skipping_header and not ln.strip():
                continue
            skipping_header = False
            cleaned_lines.append(ln)
        solution = "\n".join(cleaned_lines).strip() or text

    if not exact_query:
        exact_query = _clean_search_phrase(question or fallback_note or yt_query, max_words=12)
    if not yt_query:
        yt_query = _clean_search_phrase(exact_query or question or fallback_note or "math science solution", max_words=7)
    return question, exact_query, yt_query, board_raw, solution


def _infer_diag_kind(text):
    t = (text or "").lower()
    if any(w in t for w in ("triangle", "hypotenuse", "angle", "sin ", "cos ", "tan ", "pythagoras", "perpendicular")):
        return "triangle"
    if any(w in t for w in ("circle", "radius", "diameter", "circumference", "πr", "pi*r")):
        return "circle"
    if any(w in t for w in ("graph", "slope", "axis", "axes", "parabola", "coordinate")):
        return "axes"
    if re.search(r"[=+\-*/÷×√²³^]", t):
        return "equation"
    return "flow"


def _build_teacher_lesson(question, solution, board_raw="", fallback_note=""):
    steps = []
    if board_raw:
        for ln in board_raw.splitlines():
            s = ln.strip()
            if not s or "||" not in s:
                continue
            parts = [p.strip() for p in s.split("||")]
            say = re.sub(r"^\d+[.)]\s*", "", parts[0]).strip()
            board_txt = parts[1][:75] if len(parts) > 1 and parts[1] else say[:75]
            kind = (parts[2].lower() if len(parts) > 2 and parts[2] else _infer_diag_kind(board_txt))
            if kind not in ("equation", "formula", "triangle", "circle", "axes", "flow", "highlight"):
                kind = _infer_diag_kind(board_txt)
            eq_lines = [x.strip()[:65] for x in re.split(r";|=>", board_txt) if x.strip()][:3]
            steps.append({
                "say": say[:260],
                "board_text": board_txt,
                "diagram": {"kind": kind, "lines": eq_lines or [board_txt[:65]], "labels": []},
            })
            if len(steps) >= 5:
                break

    final_ans = ""
    m_final = re.search(r"###\s*Final\s*Answer\s*\n+([^\n#]+)", solution or "", re.I)
    if m_final:
        final_ans = re.sub(r"[*`_]+", "", m_final.group(1)).strip()[:120]

    # Instant zero-latency fallback builder if LLM skipped BOARD_STEPS
    if not steps:
        lines = [ln.strip() for ln in (solution or "").splitlines() if ln.strip()]
        cand = []
        for ln in lines:
            if ln.startswith("###"):
                continue
            clean_ln = re.sub(r"[*`_]+", "", ln)
            clean_ln = re.sub(r"^\d+[.)]\s*", "", clean_ln).strip()
            if clean_ln:
                cand.append(clean_ln)
        if not cand and (question or fallback_note):
            cand = [question or fallback_note]
        for idx, c in enumerate(cand[:4]):
            steps.append({
                "say": c[:240],
                "board_text": c[:75],
                "diagram": {"kind": _infer_diag_kind(c), "lines": [c[:64]], "labels": []},
            })

    return {
        "title": _clean_search_phrase(question or fallback_note or "AI Teacher Lesson", max_words=7) or "AI Teacher Lesson",
        "steps": steps,
        "final_answer": final_ans,
    }


def _ddg_youtube_videos(query, limit=8):
    if not query or not query.strip():
        return []
    url = f"https://html.duckduckgo.com/html/?q={quote('site:youtube.com ' + query.strip())}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
        },
    )
    found = []
    seen = set()
    try:
        raw_html = urllib.request.urlopen(req, timeout=7).read().decode("utf-8", "ignore")
        anchors = re.findall(r'class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', raw_html, re.S)
        for href, raw_title in anchors:
            decoded_url = unquote(href)
            if "uddg=" in decoded_url:
                try:
                    qs = parse_qs(urlparse(decoded_url).query)
                    if qs.get("uddg"):
                        decoded_url = unquote(qs["uddg"][0])
                except Exception:
                    pass
            m_vid = re.search(r"(?:watch\?v=|youtu\.be/|shorts/|embed/|live/)([a-zA-Z0-9_-]{11})", decoded_url)
            if not m_vid:
                continue
            vid = m_vid.group(1)
            if vid in seen:
                continue
            seen.add(vid)
            title = html_lib.unescape(re.sub(r"<[^>]+>", "", raw_title)).strip()
            title = re.sub(r"\s*-\s*YouTube\s*$", "", title, flags=re.I).strip() or f"Video Solution ({vid})"
            found.append({
                "id": vid,
                "title": title,
                "channel": "Web Search Match",
                "duration": "",
                "views": "Exact Question",
                "published": "Google/Web",
                "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                "avatar": "",
                "_from_web": True,
            })
            if len(found) >= limit:
                break
    except Exception:
        return []
    return found


def _enrich_web_video(item):
    vid = item.get("id", "")
    if not vid or not item.get("_from_web"):
        return item
    try:
        oembed_url = f"https://www.youtube.com/oembed?url={quote('https://www.youtube.com/watch?v=' + vid)}&format=json"
        req = urllib.request.Request(oembed_url, headers={"User-Agent": USER_AGENT})
        data = json.loads(urllib.request.urlopen(req, timeout=3.5).read().decode("utf-8", "ignore"))
        if data.get("title"):
            item["title"] = data["title"]
        if data.get("author_name"):
            item["channel"] = data["author_name"]
    except Exception:
        pass
    return item


def _rank_solver_videos(question_text, exact_query, exact_yt, web_yt, topic_yt, limit=12):
    merged = {}
    order_bonus = {}

    # Preserve rich YouTube metadata first, track which sources matched each ID
    for bonus, source_list in ((45, exact_yt), (55, web_yt), (15, topic_yt)):
        for idx, v in enumerate(source_list or []):
            vid = v.get("id")
            if not vid:
                continue
            pos_score = max(0, 12 - idx)
            if vid not in merged:
                merged[vid] = dict(v)
                order_bonus[vid] = bonus + pos_score
            else:
                # Prefer native YouTube metadata over sparse web item
                if merged[vid].get("_from_web") and not v.get("_from_web"):
                    merged[vid] = dict(v)
                order_bonus[vid] += bonus // 2 + 12  # boost videos found in multiple searches

    # Enrich top DDG-only results with real YouTube channel + full title
    web_only = [v for v in merged.values() if v.get("_from_web")][:4]
    if web_only:
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(_enrich_web_video, web_only))

    q_norm = re.sub(r"[^a-z0-9\s=+\-*/^.]", " ", (question_text or exact_query or "").lower())
    q_tokens = [t for t in re.split(r"[^a-z0-9]+", q_norm) if len(t) >= 2]
    # Also extract dense math expression like "2x+5=15"
    compact_exprs = re.findall(r"[0-9a-zA-Z]+\s*[+\-*/=]\s*[0-9a-zA-Z+\-*/=\s]+", question_text or exact_query or "")
    compact_exprs = [re.sub(r"\s+", "", ex.lower()) for ex in compact_exprs if len(ex.strip()) >= 4]

    scored = []
    for vid, item in merged.items():
        title_l = (item.get("title") or "").lower()
        title_compact = re.sub(r"\s+", "", title_l)
        score = order_bonus.get(vid, 0)
        for ex in compact_exprs:
            if ex in title_compact:
                score += 90
        if q_tokens:
            hits = sum(1 for tok in set(q_tokens) if tok in title_l)
            score += hits * 10
        item.pop("_from_web", None)
        scored.append((score, item))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [item for _, item in scored[:limit]]


def _ocr_space_extract(image_data_url):
    from urllib.parse import urlencode
    form = urlencode({
        "apikey": "helloworld",
        "base64Image": image_data_url,
        "language": "eng",
        "OCREngine": "2",
        "scale": "true",
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.ocr.space/parse/image",
        data=form,
        headers={"User-Agent": USER_AGENT},
    )
    resp = urllib.request.urlopen(req, timeout=15)
    body = json.loads(resp.read().decode("utf-8", "ignore"))
    parts = [p.get("ParsedText", "").strip() for p in body.get("ParsedResults", []) if p.get("ParsedText")]
    return "\n".join(parts).strip()


def solve_question_image(image_data, note="", ai_lang="auto", skip_videos=False):
    if not re.match(r"^data:image/(?:jpeg|jpg|png|webp);base64,.+$", image_data or "", re.S):
        raise ValueError("Please upload a valid JPG, PNG, or WebP image")

    lang_hint = {
        "hinglish": "Write explanations in very easy, friendly Hinglish (simple Hindi written in English letters).",
        "hindi": "Write explanations in simple, clear Hindi (Devanagari script).",
        "english": "Write explanations in very simple, crystal-clear English.",
    }.get(ai_lang, "Write explanations in very easy Hinglish (simple Hindi in English letters) unless the student's note asks for Hindi or English.")

    format_rules = (
        "Return your answer in this EXACT structured format:\n"
        "QUESTION: <write the exact question/equation from the image cleanly in 1-2 lines>\n"
        "EXACT_QUERY: <exact short searchable query matching this specific question or numbers/equation, e.g. solve 2x + 5 = 15, max 10 words>\n"
        "YOUTUBE_QUERY: <4-7 word topic search query for learning this concept on YouTube>\n"
        "BOARD_STEPS:\n"
        "1. <warm human teacher sentence speaking step 1> || <crisp chalk formula/line max 60 chars> || <equation|formula|triangle|circle|axes|flow>\n"
        "2. <spoken step 2> || <crisp chalk step 2> || <equation|formula|triangle|circle|axes|flow>\n"
        "3. <spoken final check/answer> || <Final: answer> || highlight\n"
        "SOLUTION:\n"
        "### Given / Question\n"
        "<briefly state what is given and what to find>\n\n"
        "### Concept / Formula\n"
        "<state the key formula, rule, or theorem cleanly>\n\n"
        "### Step-by-Step Solution\n"
        "1. **Step 1:** <clear step and calculation>\n"
        "2. **Step 2:** <next step and calculation>\n\n"
        "### Final Answer\n"
        "**<clear final result>**\n\n"
        "Formatting rule: Write like ChatGPT — very clean headings, numbered steps, bold key numbers/terms, and readable math symbols (×, ÷, √, ², π, ≈, =, fractions as a/b). Avoid messy raw LaTeX backslashes."
    )

    prompt_text = (
        "You are an expert, friendly AI tutor helping a student solve a question from an image.\n"
        f"{lang_hint}\n"
        "Carefully read the question/problem in the image"
        + (f" (Student note: {note})" if note else "")
        + ".\n" + format_rules
    )

    used_model = ""
    raw_answer = ""
    now = time.time()

    # 1. Try OVH Vision models (qwen3-vl-30b-a3b, gemma-4-26b-a4b)
    with _CACHE_LOCK:
        ovh_ready = _AI_MODEL_COOLDOWN.get("ovh_vision", 0)
    if now >= ovh_ready:
        for v_model in OVH_VISION_MODELS:
            try:
                payload = {
                    "model": v_model,
                    "messages": [{
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt_text},
                            {"type": "image_url", "image_url": {"url": image_data}},
                        ],
                    }],
                    "max_tokens": 1100,
                    "temperature": 0.25,
                }
                req = urllib.request.Request(
                    OVH_ENDPOINT,
                    data=json.dumps(payload).encode("utf-8"),
                    headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
                )
                resp = urllib.request.urlopen(req, timeout=22)
                body = json.loads(resp.read().decode("utf-8", "ignore"))
                content = (body["choices"][0]["message"].get("content") or "").strip()
                if content:
                    raw_answer = content
                    used_model = v_model
                    break
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    with _CACHE_LOCK:
                        _AI_MODEL_COOLDOWN["ovh_vision"] = time.time() + 45
                    break
                continue
            except Exception:
                continue

    # 2. Backup: OCR.space text extraction + fast free Text LLM solver
    if not raw_answer:
        ocr_text = ""
        try:
            ocr_text = _ocr_space_extract(image_data)
        except Exception:
            pass
        combined_q = "\n".join(x for x in (ocr_text, note) if x).strip()
        if not combined_q:
            raise RuntimeError("Image se saval read nahi ho paya. Kripya saaf photo upload karein ya neeche thoda hint likh dein.")

        text_prompt = (
            f"Question text extracted from photo (fix minor OCR typos if obvious):\n{combined_q}\n\n"
            f"{lang_hint}\n"
            + format_rules
        )
        try:
            raw_answer = _call_pollinations([
                {"role": "system", "content": "You are an expert student tutor. Always write complete, crisp, ChatGPT-formatted solutions without cutting off."},
                {"role": "user", "content": text_prompt},
            ])
            used_model = "ocr+pollinations-openai"
        except Exception:
            try:
                raw_answer, mdl = _call_devtoolbox("You are an expert student tutor.", [{"role": "user", "content": text_prompt}])
                used_model = f"ocr+{mdl}"
            except Exception:
                raw_answer = f"QUESTION: {combined_q}\nEXACT_QUERY: {combined_q[:70]}\nYOUTUBE_QUERY: {combined_q[:50]}\nSOLUTION:\n### Given / Question\n{combined_q}\n\n(AI solver abhi busy hai, thodi der baad dubara try karein.)"
                used_model = "ocr-only"

    question, exact_query, yt_query, board_raw, solution = _parse_solver_sections(raw_answer, note)
    teacher_lesson = _build_teacher_lesson(question, solution, board_raw, note)

    # Pre-warm first 2 teacher voice clips quietly in background so AI Video speaks immediately
    if edge_tts and teacher_lesson.get("steps"):
        for pre_st in teacher_lesson["steps"][:2]:
            txt = (pre_st.get("say") or "").strip()
            if txt:
                _PREFETCH_POOL.submit(synthesize_human_voice, txt, ai_lang)

    videos = []
    if not skip_videos:
        videos = find_solver_videos(question, exact_query, yt_query, limit=12)

    return {
        "ok": True,
        "question": question,
        "solution": solution,
        "teacher_lesson": teacher_lesson,
        "youtube_query": exact_query or yt_query,
        "topic_query": yt_query,
        "videos": videos,
        "model": used_model,
    }


def find_solver_videos(question, exact_query, yt_query="", limit=12):
    with ThreadPoolExecutor(max_workers=3) as pool:
        f_exact = pool.submit(youtube_search, exact_query, 10) if exact_query else None
        f_web = pool.submit(_ddg_youtube_videos, exact_query or question, 6) if (exact_query or question) else None
        f_topic = (
            pool.submit(youtube_search, yt_query, 10)
            if (yt_query and yt_query.lower() != (exact_query or "").lower())
            else None
        )
        exact_yt = f_exact.result() if f_exact else []
        web_yt = f_web.result() if f_web else []
        topic_yt = f_topic.result() if f_topic else []

    return _rank_solver_videos(question, exact_query, exact_yt, web_yt, topic_yt, limit=limit)


_TTS_CACHE = {}
_TTS_CACHE_ORDER = []


def _clean_tts_text(raw):
    s = re.sub(r"[`*_#>~]", " ", raw or "")
    s = s.replace("→", " implies ").replace("⇒", " equals ").replace("×", " times ").replace("÷", " divided by ")
    s = re.sub(r"\[?\b\d{1,2}:\d{2}(?::\d{2})?\b\]?", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:480]


def synthesize_human_voice(text, lang="auto"):
    if not edge_tts:
        raise RuntimeError("edge-tts is not installed")
    clean = _clean_tts_text(text)
    if not clean:
        raise ValueError("Missing text for speech")

    has_devanagari = bool(re.search(r"[\u0900-\u097F]", clean))
    if lang == "hindi" or has_devanagari:
        voice = "hi-IN-SwaraNeural"
    elif lang == "english":
        voice = "en-IN-NeerjaNeural"
    else:
        # Bilingual Hinglish/Indian conversational voice
        voice = "en-IN-NeerjaExpressiveNeural" if lang == "expressive" else "hi-IN-SwaraNeural"

    cache_key = f"{voice}:{clean}"
    with _CACHE_LOCK:
        cached = _TTS_CACHE.get(cache_key)
        if cached:
            return cached

    async def _gen():
        comm = edge_tts.Communicate(clean, voice, rate="+4%")
        buf = bytearray()
        async for chunk in comm.stream():
            if chunk.get("type") == "audio":
                buf.extend(chunk["data"])
        return bytes(buf)

    loop = asyncio.new_event_loop()
    try:
        audio_bytes = loop.run_until_complete(_gen())
    finally:
        loop.close()

    if not audio_bytes:
        raise RuntimeError("Empty TTS output")

    with _CACHE_LOCK:
        _TTS_CACHE[cache_key] = audio_bytes
        _TTS_CACHE_ORDER.append(cache_key)
        while len(_TTS_CACHE_ORDER) > 80:
            old = _TTS_CACHE_ORDER.pop(0)
            _TTS_CACHE.pop(old, None)
    return audio_bytes


def _parse_tutor_json(raw_text, fallback_q=""):
    raw = (raw_text or "").strip()
    # Extract outermost JSON object if wrapped in markdown fences or prose
    m_f = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", raw, re.S | re.I)
    cand = m_f.group(1) if m_f else raw
    if not cand.startswith("{"):
        i1 = cand.find("{")
        i2 = cand.rfind("}")
        if i1 != -1 and i2 > i1:
            cand = cand[i1:i2 + 1]
    parsed = None
    try:
        parsed = json.loads(cand)
    except Exception:
        parsed = None

    if isinstance(parsed, dict) and isinstance(parsed.get("steps"), list) and parsed["steps"]:
        norm_steps = []
        for idx, st in enumerate(parsed["steps"][:6]):
            if isinstance(st, str):
                norm_steps.append({
                    "say": st,
                    "board_text": st[:90],
                    "diagram": {"kind": "highlight", "lines": [st[:70]], "labels": []},
                })
                continue
            if not isinstance(st, dict):
                continue
            say = str(st.get("say") or st.get("speech") or st.get("explain") or "").strip()
            board_text = str(st.get("board_text") or st.get("write") or st.get("board") or say[:90]).strip()
            diag = st.get("diagram") if isinstance(st.get("diagram"), dict) else {}
            kind = str(diag.get("kind") or "equation").lower()
            lines = [str(x)[:75] for x in (diag.get("lines") or []) if str(x).strip()][:4]
            if not lines and board_text:
                lines = [ln.strip()[:75] for ln in re.split(r"\n|;", board_text) if ln.strip()][:3]
            labels = [str(x)[:30] for x in (diag.get("labels") or []) if str(x).strip()][:4]
            if say or board_text:
                norm_steps.append({
                    "say": say or board_text,
                    "board_text": board_text or say[:90],
                    "diagram": {"kind": kind, "lines": lines, "labels": labels},
                })
        if norm_steps:
            return {
                "title": str(parsed.get("title") or fallback_q or "Quick Explanation")[:60],
                "steps": norm_steps,
                "final_answer": str(parsed.get("final_answer") or "")[:140],
            }

    # Graceful fallback if model answered in plain text / markdown
    paras = [p.strip() for p in re.split(r"\n{1,2}", raw) if p.strip()][:5]
    if not paras:
        paras = [raw or "Is point ko dhyaan se samjhiye."]
    steps = []
    for p in paras:
        clean_p = re.sub(r"[`#*]+", "", p).strip()
        steps.append({
            "say": clean_p[:260],
            "board_text": clean_p[:85],
            "diagram": {"kind": "equation" if re.search(r"[=+\-*/^]", clean_p) else "flow", "lines": [clean_p[:68]], "labels": []},
        })
    return {
        "title": (fallback_q or "Video Doubt")[:55],
        "steps": steps,
        "final_answer": steps[-1]["board_text"][:100] if steps else "",
    }


def ask_video_scratch_tutor(video_id, current_time, question_text, image_data="", ai_lang="auto", video_meta=None):
    q_clean = (question_text or "").strip() or "Ye screen par jo chal raha hai use aasan tarike se samjhao."
    video_data = None
    if video_id and video_id != "__general__":
        with _CACHE_LOCK:
            cached = _VIDEO_CACHE.get(video_id)
            if cached:
                video_data = cached["data"]
        if not video_data and video_meta:
            video_data = video_meta

    context_block = _build_ai_context(video_data, current_time)
    lang_rule = {
        "hinglish": "Use natural warm Hinglish (easy Hindi written in English letters, like a friendly Indian tutor speaking).",
        "hindi": "Use very simple spoken Hindi (Devanagari) mixed with easy daily terms.",
        "english": "Use very simple, warm spoken Indian English like a friendly teacher.",
    }.get(ai_lang, "Use natural warm Hinglish (easy Hindi in English letters) unless the question is clearly pure English or Devanagari Hindi.")

    tutor_prompt = (
        "You are a warm, friendly human teacher explaining a student's doubt right over a paused video screen using a live scratchpad/blackboard.\n"
        f"{lang_rule}\n"
        f"Current video time: {format_ts(current_time)}.\n"
        f"Student question: {q_clean}\n\n"
        "Return ONLY valid JSON (no extra commentary) in this exact schema:\n"
        "{\n"
        '  "title": "Short 3-5 word topic",\n'
        '  "steps": [\n'
        "    {\n"
        '      "say": "Natural conversational spoken sentence (1-2 short sentences, easy to speak aloud)",\n'
        '      "board_text": "Crisp line written on scratchpad (max 65 chars)",\n'
        '      "diagram": {\n'
        '        "kind": "equation|formula|triangle|circle|axes|flow|highlight",\n'
        '        "lines": ["short board line 1", "short board line 2"],\n'
        '        "labels": ["short label 1", "short label 2"]\n'
        "      }\n"
        "    }\n"
        "  ],\n"
        '  "final_answer": "Short key takeaway or final result"\n'
        "}\n"
        "Use 3 to 4 crisp steps. Use readable symbols (×, ÷, √, ², π, →, =) — no raw LaTeX backslashes.\n\n"
        f"--- VIDEO CONTEXT ---\n{context_block}"
    )

    used_model = ""
    raw_reply = ""
    has_img = bool(re.match(r"^data:image/(?:jpeg|jpg|png|webp);base64,.+$", image_data or "", re.S))

    if has_img:
        with _CACHE_LOCK:
            ovh_ready = _AI_MODEL_COOLDOWN.get("ovh_vision", 0)
        if time.time() >= ovh_ready:
            for v_model in OVH_VISION_MODELS:
                try:
                    payload = {
                        "model": v_model,
                        "messages": [{
                            "role": "user",
                            "content": [
                                {"type": "text", "text": tutor_prompt + "\nNote: Student may have circled or underlined part of the video frame with red/yellow pen — focus especially on that marked area!"},
                                {"type": "image_url", "image_url": {"url": image_data}},
                            ],
                        }],
                        "max_tokens": 900,
                        "temperature": 0.3,
                    }
                    req = urllib.request.Request(
                        OVH_ENDPOINT,
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
                    )
                    resp = urllib.request.urlopen(req, timeout=18)
                    body = json.loads(resp.read().decode("utf-8", "ignore"))
                    content = (body["choices"][0]["message"].get("content") or "").strip()
                    if content:
                        raw_reply = content
                        used_model = v_model
                        break
                except urllib.error.HTTPError as e:
                    if e.code == 429:
                        with _CACHE_LOCK:
                            _AI_MODEL_COOLDOWN["ovh_vision"] = time.time() + 45
                        break
                    continue
                except Exception:
                    continue

    if not raw_reply:
        msgs = [
            {"role": "system", "content": "Return ONLY valid JSON for an interactive voice + whiteboard tutor."},
            {"role": "user", "content": tutor_prompt},
        ]
        try:
            raw_reply = _call_pollinations(msgs)
            used_model = "pollinations-openai"
        except Exception:
            try:
                raw_reply, mdl = _call_devtoolbox("Return ONLY valid JSON.", [{"role": "user", "content": tutor_prompt}])
                used_model = mdl
            except Exception:
                res = ask_ai_assistant(video_id, current_time, [{"role": "user", "content": q_clean}], video_meta, ai_lang, "concise")
                raw_reply = res.get("reply", "")
                used_model = res.get("model", "fallback")

    parsed = _parse_tutor_json(raw_reply, q_clean)
    return {"ok": True, "model": used_model, **parsed}


def _guard_secret():
    os.makedirs(GUARD_DIR, exist_ok=True)
    if os.path.isfile(GUARD_SECRET_FILE):
        with open(GUARD_SECRET_FILE, "rb") as f:
            raw = f.read().strip()
            if len(raw) >= 32:
                return raw
    sec = secrets.token_hex(32).encode("utf-8")
    with open(GUARD_SECRET_FILE, "wb") as f:
        f.write(sec)
    return sec


def _guard_sign(username):
    payload = base64.urlsafe_b64encode(username.encode("utf-8")).decode("ascii")
    sig = hmac.new(_guard_secret(), payload.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def _guard_verify(token):
    if not token or "." not in token:
        return None
    try:
        payload, sig = token.split(".", 1)
        expected = hmac.new(_guard_secret(), payload.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        uname = base64.urlsafe_b64decode(payload.encode("ascii")).decode("utf-8")
        if re.match(r"^[a-z0-9_.-]{3,32}$", uname):
            return uname
    except Exception:
        return None
    return None


def _hash_password(password, salt_hex=None):
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 200_000)
    return salt.hex(), dk.hex()


def _guard_user_file(username):
    return os.path.join(GUARD_USERS_DIR, f"{username}.json")


def _guard_user_cap_dir(username):
    return os.path.join(GUARD_CAPTURES_DIR, username)


def _guard_load_index(username):
    idx_path = os.path.join(_guard_user_cap_dir(username), "index.json")
    if os.path.isfile(idx_path):
        try:
            with open(idx_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data if isinstance(data, list) else []
        except Exception:
            return []
    return []


def _guard_save_index(username, items):
    cdir = _guard_user_cap_dir(username)
    os.makedirs(cdir, exist_ok=True)
    idx_path = os.path.join(cdir, "index.json")
    with open(idx_path, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=2)


class StreamAIHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        # Clean concise logging
        pass

    def log_error(self, format, *args):
        pass

    def finish(self):
        try:
            super().finish()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass

    def _safe_write_response(self, status, content_type, body, extra_headers=None):
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            for k, v in (extra_headers or []):
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError, OSError):
            return

    def _send_json(self, status, data, set_cookie=None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        hdrs = [("Cache-Control", "no-store")]
        if set_cookie:
            hdrs.append(("Set-Cookie", set_cookie))
        self._safe_write_response(status, "application/json; charset=utf-8", body, hdrs)

    def _get_guard_user(self):
        raw_cookie = self.headers.get("Cookie") or ""
        if not raw_cookie:
            return None
        c = http.cookies.SimpleCookie()
        try:
            c.load(raw_cookie)
        except Exception:
            return None
        m = c.get("guard_session")
        uname = _guard_verify(m.value) if m else None
        if uname and os.path.isfile(_guard_user_file(uname)):
            return uname
        return None

    def _send_text(self, status, text, content_type="text/plain; charset=utf-8"):
        body = text.encode("utf-8")
        self._safe_write_response(status, content_type, body)

    def _serve_static(self, rel_path):
        if rel_path in ("", "/"):
            rel_path = "/index.html"
        safe_path = os.path.normpath(rel_path.lstrip("/"))
        if safe_path.startswith(".."):
            try:
                self.send_error(403)
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            return
        full_path = os.path.join(PUBLIC_DIR, safe_path)
        if not os.path.isfile(full_path):
            full_path = os.path.join(PUBLIC_DIR, "index.html")
        ext = os.path.splitext(full_path)[1].lower()
        mime = MIME_TYPES.get(ext, "application/octet-stream")
        with open(full_path, "rb") as f:
            data = f.read()
        cc = "no-store, no-cache, must-revalidate" if (ext in (".html", ".js", ".css", ".webmanifest") or safe_path == "sw.js") else "public, max-age=86400"
        self._safe_write_response(200, mime, data, [("Cache-Control", cc)])

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/api/health":
            return self._send_json(200, {"ok": True, "service": "StreamAI"})

        if path == "/api/guard/session":
            uname = self._get_guard_user()
            return self._send_json(200, {"username": uname})

        if path == "/api/guard/captures":
            uname = self._get_guard_user()
            if not uname:
                return self._send_json(401, {"error": "Please sign in to Guard Cam first"})
            with _GUARD_LOCK:
                items = _guard_load_index(uname)
            return self._send_json(200, {"username": uname, "captures": items})

        if path == "/api/guard/image":
            uname = self._get_guard_user()
            if not uname:
                self.send_error(401, "Unauthorized")
                return
            cid = (qs.get("id", [""])[0] or "").strip()
            if not re.match(r"^[A-Za-z0-9_-]{8,50}$", cid):
                self.send_error(400, "Invalid image id")
                return
            img_path = os.path.join(_guard_user_cap_dir(uname), f"{cid}.jpg")
            if not os.path.isfile(img_path):
                self.send_error(404, "Image not found")
                return
            with open(img_path, "rb") as f:
                data = f.read()
            self._safe_write_response(200, "image/jpeg", data, [("Cache-Control", "private, max-age=3600")])
            return

        if path == "/api/download-project":
            return self._serve_project_zip()

        if path == "/api/search":
            q = (qs.get("q", [""])[0] or "").strip()
            if not q:
                return self._send_json(400, {"error": "Missing query"})
            if qs.get("web", [""])[0] == "1":
                with ThreadPoolExecutor(max_workers=2) as pool:
                    f_yt = pool.submit(youtube_search, q, 12)
                    f_web = pool.submit(_ddg_youtube_videos, q, 8)
                    results = _rank_solver_videos(q, q, f_yt.result(), f_web.result(), [], limit=12)
            else:
                results = youtube_search(q)
            return self._send_json(200, {"query": q, "results": results})

        if path == "/api/trending":
            cat = (qs.get("cat", ["trending"])[0] or "trending").strip().lower()
            query_map = {
                "trending": "trending videos today India",
                "music": "top trending music songs official video",
                "tech": "latest technology review gadget",
                "coding": "programming coding tutorial projects",
                "gaming": "gaming walkthrough highlights",
                "hindi": "hindi knowledge documentary podcast",
                "podcasts": "best podcast interview clips",
                "science": "science space physics explained",
            }
            q = query_map.get(cat, cat)
            results = youtube_search(q)
            return self._send_json(200, {"category": cat, "results": results})

        if path == "/api/solver-videos":
            q_txt = (qs.get("question", [""])[0] or "").strip()
            ex_q = (qs.get("exact", [""])[0] or q_txt).strip()
            tp_q = (qs.get("topic", [""])[0] or "").strip()
            if not (ex_q or q_txt or tp_q):
                return self._send_json(400, {"error": "Missing query"})
            videos = find_solver_videos(q_txt, ex_q, tp_q, limit=12)
            return self._send_json(200, {"ok": True, "videos": videos})

        if path == "/api/prefetch":
            raw_ids = (qs.get("ids", [""])[0] or qs.get("id", [""])[0] or "").strip()
            vids = [v.strip() for v in raw_ids.split(",") if v.strip()]
            _schedule_prefetch(vids)
            return self._send_json(200, {"ok": True, "queued": len(vids[:3])})

        if path == "/api/video":
            vid = (qs.get("id", [""])[0] or "").strip()
            fast_mode = qs.get("fast", ["0"])[0] == "1"
            if not re.match(r"^[A-Za-z0-9_-]{6,20}$", vid):
                return self._send_json(400, {"error": "Invalid video id"})
            try:
                details = get_video_details(vid, fast=fast_mode)
                public_payload = {
                    k: v
                    for k, v in details.items()
                    if k not in ("stream_map", "vtt", "transcript_lines")
                }
                public_payload["transcript_count"] = len(details.get("transcript_lines", []))
                return self._send_json(200, public_payload)
            except Exception as e:
                return self._send_json(500, {"error": str(e)})

        if path == "/api/video-extras":
            vid = (qs.get("id", [""])[0] or "").strip()
            if not re.match(r"^[A-Za-z0-9_-]{6,20}$", vid):
                return self._send_json(400, {"error": "Invalid video id"})
            with _CACHE_LOCK:
                ev = _EXTRA_EVENTS.get(vid)
                cached = _VIDEO_CACHE.get(vid)
            if ev and cached and not cached["data"].get("extras_ready"):
                ev.wait(timeout=3.5)
            details = get_video_details(vid, fast=True)
            return self._send_json(200, {
                "id": vid,
                "qualities": details.get("qualities") or [],
                "download_options": details.get("download_options") or [],
                "default_quality": details.get("default_quality") or "360",
                "chapters": details.get("chapters") or [],
                "has_captions": bool(details.get("has_captions")),
                "caption_lang": details.get("caption_lang") or "",
                "transcript_count": len(details.get("transcript_lines", [])),
                "related": details.get("related") or [],
                "description": details.get("description") or "",
                "extras_ready": bool(details.get("extras_ready")),
            })

        if path == "/api/tts":
            txt = (qs.get("text", [""])[0] or "").strip()
            lang = (qs.get("lang", ["auto"])[0] or "auto").strip().lower()
            try:
                audio_bytes = synthesize_human_voice(txt, lang)
                self._safe_write_response(200, "audio/mpeg", audio_bytes, [("Cache-Control", "public, max-age=3600")])
            except Exception as e:
                self._send_json(503, {"error": str(e)})
            return

        if path == "/api/captions":
            vid = (qs.get("id", [""])[0] or "").strip()
            if not re.match(r"^[A-Za-z0-9_-]{6,20}$", vid):
                return self._send_text(400, "Invalid video id")
            try:
                details = get_video_details(vid)
                vtt = details.get("vtt") or "WEBVTT\n"
                return self._send_text(200, vtt, "text/vtt; charset=utf-8")
            except Exception:
                return self._send_text(200, "WEBVTT\n", "text/vtt; charset=utf-8")

        if path == "/api/open-url":
            raw_url = (qs.get("url", [""])[0] or "").strip()
            try:
                details = open_video_url(raw_url)
                public_payload = {
                    k: v
                    for k, v in details.items()
                    if k not in ("stream_map", "vtt", "transcript_lines")
                }
                public_payload["transcript_count"] = len(details.get("transcript_lines", []))
                return self._send_json(200, public_payload)
            except ValueError as e:
                return self._send_json(400, {"error": str(e)})
            except Exception as e:
                return self._send_json(500, {"error": str(e)})

        if path == "/api/stream":
            vid = (qs.get("id", [""])[0] or "").strip()
            q = (qs.get("q", ["auto"])[0] or "auto").strip()
            if not re.match(r"^[A-Za-z0-9_-]{6,20}$", vid):
                self.send_error(400, "Invalid video id")
                return
            return self._proxy_stream(vid, q)

        if path == "/api/download":
            vid = (qs.get("id", [""])[0] or "").strip()
            q = (qs.get("q", ["auto"])[0] or "auto").strip()
            if not re.match(r"^[A-Za-z0-9_-]{6,20}$", vid):
                self.send_error(400, "Invalid video id")
                return
            return self._proxy_stream(vid, q, as_download=True)

        return self._serve_static(path)

    def _serve_project_zip(self):
        buf = io.BytesIO()
        include_root = ("server.py", "requirements.txt", "Dockerfile", ".dockerignore", "render.yaml", "DEPLOY.md", "start.sh")
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for fname in include_root:
                fp = os.path.join(BASE_DIR, fname)
                if os.path.isfile(fp):
                    zf.write(fp, fname)
            for root, _, files in os.walk(PUBLIC_DIR):
                for fname in files:
                    fp = os.path.join(root, fname)
                    arc = os.path.relpath(fp, BASE_DIR)
                    zf.write(fp, arc)
        data = buf.getvalue()
        self._safe_write_response(
            200,
            "application/zip",
            data,
            [("Content-Disposition", 'attachment; filename="streamai-pwa.zip"'), ("Cache-Control", "no-store")],
        )

    def _proxy_stream(self, video_id, quality="auto", as_download=False):
        try:
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except Exception:
            pass
        range_header = self.headers.get("Range")
        for attempt in range(2):
            conn = None
            pool_key = None
            completed = False
            upstream = None
            try:
                details = get_video_details(video_id, force_refresh=(attempt == 1), fast=True)
                smap = details.get("stream_map") or {}
                entry = smap.get(quality) or smap.get("auto")
                if not entry or not entry.get("url"):
                    self.send_error(404, "Direct stream unavailable")
                    return
                stream_url = entry["url"]
                headers = dict(entry.get("headers") or {})
                headers.setdefault("User-Agent", USER_AGENT)
                if range_header:
                    headers["Range"] = range_header
                conn, upstream, pool_key = _open_keepalive_stream(stream_url, headers, timeout=22)

                if upstream.status >= 400:
                    code = upstream.status
                    reason = upstream.reason
                    upstream.read()
                    _release_upstream_conn(*pool_key, conn, reusable=False)
                    conn = None
                    if code in (403, 410) and attempt == 0:
                        continue
                    self.send_error(code, str(reason))
                    return

                self.send_response(upstream.status)
                ct = upstream.getheader("Content-Type") or entry.get("mime") or "video/mp4"
                self.send_header("Content-Type", "application/octet-stream" if as_download else ct)
                self.send_header("Accept-Ranges", "bytes")
                if as_download:
                    safe_title = re.sub(r"[^A-Za-z0-9._ -]+", "", details.get("title") or "video").strip()[:50] or "video"
                    ext = entry.get("ext") or ("m4a" if quality == "audio" else "mp4")
                    suffix = "audio" if quality == "audio" else f"{quality}p"
                    self.send_header("Content-Disposition", f'attachment; filename="{safe_title}_{suffix}.{ext}"')
                cl = upstream.getheader("Content-Length")
                if cl:
                    self.send_header("Content-Length", cl)
                cr = upstream.getheader("Content-Range")
                if cr:
                    self.send_header("Content-Range", cr)
                self.send_header("Cache-Control", "no-store")
                self.end_headers()

                while True:
                    chunk = upstream.read(262144)
                    if not chunk:
                        completed = True
                        break
                    self.wfile.write(chunk)

                reusable = completed and (upstream.getheader("Connection", "").lower() != "close")
                _release_upstream_conn(*pool_key, conn, reusable=reusable)
                conn = None
                return
            except (BrokenPipeError, ConnectionResetError):
                if conn and pool_key:
                    _release_upstream_conn(*pool_key, conn, reusable=False)
                return
            except Exception as e:
                if conn and pool_key:
                    _release_upstream_conn(*pool_key, conn, reusable=False)
                if attempt == 0:
                    continue
                try:
                    self.send_error(502, str(e))
                except Exception:
                    pass
                return

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(min(length, 4_500_000))
            body = json.loads(raw.decode("utf-8")) if raw else {}
        except Exception:
            return self._send_json(400, {"error": "Invalid JSON body"})

        if path == "/api/guard/register":
            uname = (body.get("username") or "").strip().lower()
            pwd = body.get("password") or ""
            if not re.match(r"^[a-z0-9_.-]{3,32}$", uname):
                return self._send_json(400, {"error": "Username 3-32 chars (a-z, 0-9, ., _, -) hona chahiye"})
            if len(pwd) < 4:
                return self._send_json(400, {"error": "Password kam se kam 4 characters ka rakhein"})
            os.makedirs(GUARD_USERS_DIR, exist_ok=True)
            uf = _guard_user_file(uname)
            with _GUARD_LOCK:
                if os.path.isfile(uf):
                    return self._send_json(409, {"error": "Ye username pehle se bana hai, Login karein"})
                salt_hex, hash_hex = _hash_password(pwd)
                with open(uf, "w", encoding="utf-8") as f:
                    json.dump({"username": uname, "salt": salt_hex, "hash": hash_hex, "createdAt": int(time.time() * 1000)}, f)
                os.makedirs(_guard_user_cap_dir(uname), exist_ok=True)
            cookie = f"guard_session={_guard_sign(uname)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000"
            return self._send_json(200, {"username": uname}, set_cookie=cookie)

        if path == "/api/guard/login":
            uname = (body.get("username") or "").strip().lower()
            pwd = body.get("password") or ""
            uf = _guard_user_file(uname)
            if not re.match(r"^[a-z0-9_.-]{3,32}$", uname) or not os.path.isfile(uf):
                return self._send_json(401, {"error": "Invalid username ya password"})
            with _GUARD_LOCK:
                with open(uf, "r", encoding="utf-8") as f:
                    rec = json.load(f)
            _, check_hex = _hash_password(pwd, rec.get("salt"))
            if not hmac.compare_digest(check_hex, rec.get("hash", "")):
                return self._send_json(401, {"error": "Invalid username ya password"})
            cookie = f"guard_session={_guard_sign(uname)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000"
            return self._send_json(200, {"username": uname}, set_cookie=cookie)

        if path == "/api/guard/logout":
            cookie = "guard_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
            return self._send_json(200, {"ok": True}, set_cookie=cookie)

        if path == "/api/guard/upload":
            uname = self._get_guard_user()
            if not uname:
                return self._send_json(401, {"error": "Not signed in"})
            img_b64 = body.get("imageData") or ""
            m = re.match(r"^data:image/(?:jpeg|jpg|png|webp);base64,(.+)$", img_b64, re.S)
            if not m:
                return self._send_json(400, {"error": "Invalid image data"})
            try:
                img_bytes = base64.b64decode(m.group(1))
            except Exception:
                return self._send_json(400, {"error": "Corrupt base64 image"})
            if len(img_bytes) > 3_500_000:
                return self._send_json(413, {"error": "Image too large"})

            cap_id = f"cap_{int(time.time() * 1000)}_{secrets.token_hex(4)}"
            cdir = _guard_user_cap_dir(uname)
            with _GUARD_LOCK:
                os.makedirs(cdir, exist_ok=True)
                with open(os.path.join(cdir, f"{cap_id}.jpg"), "wb") as f:
                    f.write(img_bytes)
                items = _guard_load_index(uname)
                entry = {
                    "id": cap_id,
                    "ts": int(time.time() * 1000),
                    "confidence": int(body.get("confidence") or 0),
                    "camera": str(body.get("camera") or "camera")[:20],
                    "detector": str(body.get("detector") or "AI")[:30],
                }
                items.insert(0, entry)
                # Keep newest 200 images per account
                for old in items[200:]:
                    old_fp = os.path.join(cdir, f"{old['id']}.jpg")
                    if os.path.isfile(old_fp):
                        try:
                            os.remove(old_fp)
                        except OSError:
                            pass
                items = items[:200]
                _guard_save_index(uname, items)
            return self._send_json(200, {"ok": True, "capture": entry})

        if path == "/api/guard/delete":
            uname = self._get_guard_user()
            if not uname:
                return self._send_json(401, {"error": "Not signed in"})
            cid = (body.get("id") or "").strip()
            clear_all = bool(body.get("all"))
            cdir = _guard_user_cap_dir(uname)
            with _GUARD_LOCK:
                items = _guard_load_index(uname)
                if clear_all:
                    for it in items:
                        fp = os.path.join(cdir, f"{it['id']}.jpg")
                        if os.path.isfile(fp):
                            try:
                                os.remove(fp)
                            except OSError:
                                pass
                    _guard_save_index(uname, [])
                elif cid:
                    items = [it for it in items if it.get("id") != cid]
                    fp = os.path.join(cdir, f"{cid}.jpg")
                    if os.path.isfile(fp):
                        try:
                            os.remove(fp)
                        except OSError:
                            pass
                    _guard_save_index(uname, items)
            return self._send_json(200, {"ok": True})

        if path == "/api/tts":
            try:
                txt = (body.get("text") or "").strip()
                lang = (body.get("lang") or "auto").strip().lower()
                audio_bytes = synthesize_human_voice(txt, lang)
                self._safe_write_response(200, "audio/mpeg", audio_bytes)
            except Exception as e:
                self._send_json(503, {"error": str(e)})
            return

        if path == "/api/video-tutor":
            try:
                video_id = (body.get("videoId") or "").strip()
                current_time = body.get("currentTime") or 0
                question_text = (body.get("question") or "").strip()
                image_data = body.get("imageData") or ""
                ai_lang = (body.get("aiLang") or "auto").strip().lower()
                video_meta = body.get("videoMeta")
                res = ask_video_scratch_tutor(video_id, current_time, question_text, image_data, ai_lang, video_meta)
                return self._send_json(200, res)
            except Exception as e:
                return self._send_json(500, {"error": str(e)})

        if path == "/api/solve-image":
            try:
                img_data = body.get("imageData") or ""
                note = (body.get("note") or "").strip()
                ai_lang = (body.get("aiLang") or "auto").strip().lower()
                skip_videos = bool(body.get("fast"))
                res = solve_question_image(img_data, note, ai_lang, skip_videos=skip_videos)
                return self._send_json(200, res)
            except ValueError as e:
                return self._send_json(400, {"error": str(e)})
            except Exception as e:
                return self._send_json(500, {"error": str(e)})

        if path != "/api/ai":
            self.send_error(404)
            return

        try:
            video_id = (body.get("videoId") or "").strip()
            current_time = body.get("currentTime") or 0
            messages = body.get("messages") or []
            video_meta_hint = body.get("videoMeta")
            ai_lang = (body.get("aiLang") or "auto").strip().lower()
            ai_style = (body.get("aiStyle") or "concise").strip().lower()
            result = ask_ai_assistant(video_id, current_time, messages, video_meta_hint, ai_lang, ai_style)
            return self._send_json(200, result)
        except Exception as e:
            return self._send_json(200, {
                "reply": f"AI response process karte waqt temporary issue aaya ({e}). Kripya dubara try karein.",
                "model": "error-recovery",
                "provider": "local",
            })


class SafeThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, request, client_address):
        import sys
        _, exc, _ = sys.exc_info()
        if isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def main():
    os.makedirs(PUBLIC_DIR, exist_ok=True)
    server = SafeThreadingHTTPServer(("0.0.0.0", PORT), StreamAIHandler)
    print(f"StreamAI PWA running at http://localhost:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
