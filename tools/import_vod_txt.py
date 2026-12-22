#!/usr/bin/env python3
"""
Importa archivos .txt / .m3u con listas VOD (películas, series o enlaces Xtream)
hacia playlists/vod-<slug>.m3u, actualiza config.json y opcionalmente publica en GitHub.

Ejemplos:
  python tools/import_vod_txt.py demo.txt --name "Demo Series"
  python tools/import_vod_txt.py demo.txt --name "Demo Series" --publish
  python tools/import_vod_txt.py demo.txt --extract-xtream
"""

import argparse
import base64
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone

REPO_DEFAULT = "imyragency-cmyk/raichutv"
BRANCH_DEFAULT = "main"

SERIES_EP_RE = re.compile(
    r"(?:\bS(\d{1,2})\s*E(\d{1,3})\b|\bT(\d{1,2})\s*E(\d{1,3})\b|\b(\d{1,2})x(\d{1,3})\b)",
    re.IGNORECASE,
)
XTREAM_URL_RE = re.compile(
    r"^(https?://[^/\s]+)/(?:live|movie|series)/([^/\s]+)/([^/\s]+)/[^/\s]+$",
    re.IGNORECASE,
)
GROUP_TITLE_RE = re.compile(r'group-title="([^"]*)"', re.IGNORECASE)


def slugify(text):
    s = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").strip().lower()).strip("-")
    return s or "vod-demo"


def parse_txt_entries(raw_text):
    entries = []
    extinf = ""
    title = ""
    extras = []

    for raw in raw_text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.upper().startswith("#EXTM3U"):
            continue
        if line.startswith("#EXTINF:"):
            extinf = line
            comma = line.rfind(",")
            title = line[comma + 1 :].strip() if comma >= 0 else "VOD"
            extras = []
            continue
        if line.startswith("#EXTVLCOPT:"):
            extras.append(line)
            continue
        if line.startswith("#"):
            continue
        if line.lower().startswith(("http://", "https://")):
            if not extinf:
                title = line.rsplit("/", 1)[-1]
                extinf = f'#EXTINF:-1 group-title="VOD",{title}'
            entries.append(
                {
                    "extinf": extinf,
                    "title": title,
                    "extras": extras,
                    "url": line,
                }
            )
            extinf = ""
            title = ""
            extras = []
    return entries


def analyze_entries(entries):
    movies = 0
    episodes = 0
    series_names = set()
    groups = set()
    xtream_servers = {}

    for e in entries:
        m_grp = GROUP_TITLE_RE.search(e["extinf"])
        if m_grp and m_grp.group(1).strip():
            groups.add(m_grp.group(1).strip())

        m_ep = SERIES_EP_RE.search(e["title"])
        if m_ep:
            episodes += 1
            show = re.sub(r"[\-–:|]+\s*$", "", e["title"][: m_ep.start()]).strip() or e["title"]
            series_names.add(show.lower())
        else:
            movies += 1

        m_xt = XTREAM_URL_RE.match(e["url"])
        if m_xt:
            server, user, pwd = m_xt.group(1), m_xt.group(2), m_xt.group(3)
            key = (server.lower(), user, pwd)
            xtream_servers[key] = {"server": server, "username": user, "password": pwd}

    return {
        "total": len(entries),
        "movies": movies,
        "episodes": episodes,
        "series_count": len(series_names),
        "groups": sorted(groups),
        "xtream": list(xtream_servers.values()),
    }


def build_clean_m3u(entries):
    lines = ["#EXTM3U"]
    seen = set()
    for e in entries:
        if e["url"] in seen:
            continue
        seen.add(e["url"])
        lines.append(e["extinf"])
        lines.extend(e["extras"])
        lines.append(e["url"])
    return "\n".join(lines) + "\n"


def update_local_config(config_path, source_entry):
    if os.path.exists(config_path):
        with open(config_path, encoding="utf-8") as fh:
            cfg = json.load(fh)
    else:
        cfg = {
            "schemaVersion": 1,
            "brand": {"appName": "RaichuTV", "tagline": "Siempre en vivo.", "announcement": ""},
            "livePlaylists": [],
            "vodPlaylists": [],
            "epgUrls": ["https://teleonline.github.io/epg/epg.xml.gz"],
            "update": {"latestVersionCode": 1, "latestVersionName": "1.0.0", "apkUrl": "", "releaseNotes": "", "forceUpdate": False},
        }
    vod_list = cfg.setdefault("vodPlaylists", [])
    replaced = False
    for i, item in enumerate(vod_list):
        if item.get("id") == source_entry["id"]:
            vod_list[i] = source_entry
            replaced = True
            break
    if not replaced:
        vod_list.append(source_entry)
    cfg["updatedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with open(config_path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(cfg, fh, indent=2, ensure_ascii=False)
        fh.write("\n")


def gh_put_file(gh_cmd, repo, branch, remote_path, local_path, message):
    with open(local_path, "rb") as fh:
        b64 = base64.b64encode(fh.read()).decode("ascii")
    sha = None
    chk = subprocess.run(
        [gh_cmd, "api", f"repos/{repo}/contents/{remote_path}?ref={branch}"],
        capture_output=True,
        text=True,
    )
    if chk.returncode == 0:
        try:
            sha = json.loads(chk.stdout).get("sha")
        except Exception:
            pass
    payload = {"message": message, "content": b64, "branch": branch}
    if sha:
        payload["sha"] = sha
    res = subprocess.run(
        [gh_cmd, "api", "-X", "PUT", f"repos/{repo}/contents/{remote_path}", "--input", "-"],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f"Error subiendo {remote_path}: {res.stderr.strip()}")
    return json.loads(res.stdout).get("content", {}).get("html_url", "")


def find_gh_cmd():
    plugin_gh = os.path.expanduser(
        r"~\.gemini\config\plugins\github\skills\github\scripts\gh.cmd"
    )
    if os.path.exists(plugin_gh):
        return plugin_gh
    return "gh"


def main():
    parser = argparse.ArgumentParser(description="Importar archivo .txt/.m3u VOD a RaichuTV.")
    parser.add_argument("input_file", help="Ruta al archivo .txt o .m3u con enlaces VOD")
    parser.add_argument("--name", default="", help="Nombre interno para la lista VOD")
    parser.add_argument("--config", default="config.json", help="Ruta a config.json (default: config.json)")
    parser.add_argument("--repo", default=REPO_DEFAULT, help="Repo GitHub owner/name")
    parser.add_argument("--branch", default=BRANCH_DEFAULT, help="Rama de GitHub (default: main)")
    parser.add_argument(
        "--extract-xtream",
        action="store_true",
        help="Si los enlaces son Xtream (/series/user/pass/id), registrar como fuente Xtream en config.json",
    )
    parser.add_argument("--publish", action="store_true", help="Subir playlist y config.json a GitHub automáticamente")
    parser.add_argument("--dry-run", action="store_true", help="Solo analizar el archivo sin modificar disco ni GitHub")
    args = parser.parse_args()

    with open(args.input_file, encoding="utf-8", errors="replace") as fh:
        raw_text = fh.read()

    entries = parse_txt_entries(raw_text)
    if not entries:
        print("No se encontraron enlaces HTTP/HTTPS válidos en el archivo.", file=sys.stderr)
        return 1

    stats = analyze_entries(entries)
    print(
        f"Analizado: {stats['total']} enlaces | Películas: {stats['movies']} | "
        f"Series: {stats['series_count']} ({stats['episodes']} episodios) | "
        f"Grupos: {len(stats['groups'])} | Servidores Xtream detectados: {len(stats['xtream'])}"
    )
    if stats["groups"]:
        print("Grupos:", ", ".join(stats["groups"][:10]))
    if stats["xtream"]:
        for xt in stats["xtream"]:
            print(f"  Xtream detectado -> server={xt['server']} user={xt['username']}")

    if args.dry_run:
        return 0

    base_name = args.name.strip() or os.path.splitext(os.path.basename(args.input_file))[0]
    slug = slugify(base_name)

    if args.extract_xtream and stats["xtream"]:
        xt = stats["xtream"][0]
        src_entry = {
            "id": f"xt_{slug}",
            "name": base_name,
            "type": "xtream",
            "server": xt["server"],
            "username": xt["username"],
            "password": xt["password"],
            "enabled": True,
        }
        update_local_config(args.config, src_entry)
        print(f"Registrado servidor Xtream '{base_name}' en {args.config}")
        if args.publish:
            gh = find_gh_cmd()
            url = gh_put_file(gh, args.repo, args.branch, "config.json", args.config, f"RaichuTV: agregar Xtream VOD {base_name}")
            print("Publicado config.json ->", url)
        return 0

    out_rel = f"playlists/vod-{slug}.m3u"
    os.makedirs(os.path.dirname(out_rel), exist_ok=True)
    m3u_content = build_clean_m3u(entries)
    with open(out_rel, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(m3u_content)

    raw_url = f"https://raw.githubusercontent.com/{args.repo}/{args.branch}/{out_rel}"
    src_entry = {
        "id": f"vod_{slug}",
        "name": base_name,
        "type": "m3u",
        "url": raw_url,
        "enabled": True,
    }
    update_local_config(args.config, src_entry)
    print(f"Generado {out_rel} ({len(entries)} entradas) y registrado en {args.config}")

    if args.publish:
        gh = find_gh_cmd()
        u1 = gh_put_file(gh, args.repo, args.branch, out_rel, out_rel, f"RaichuTV: subir lista VOD {base_name}")
        u2 = gh_put_file(gh, args.repo, args.branch, "config.json", args.config, f"RaichuTV: activar VOD {base_name}")
        print("Publicado M3U ->", u1)
        print("Publicado config.json ->", u2)

    return 0


if __name__ == "__main__":
    sys.exit(main())
