# Download free CC0 3D model packs (Kenney) and build assets/catalog.json for the AI director.
# Runs on GitHub Actions (needs internet). Every Kenney pack is CC0 (public domain): free for commercial use.
import io, json, os, re, struct, sys, urllib.request, zipfile

PACKS = sys.argv[1:] or [
    "furniture-kit", "city-kit-commercial", "city-kit-suburban", "city-kit-roads", "city-kit-industrial", "car-kit",
    "nature-kit", "food-kit", "building-kit", "modular-buildings", "survival-kit", "castle-kit", "fantasy-town-kit",
    "pirate-kit", "graveyard-kit", "holiday-kit", "cube-pets", "train-kit", "market-kit", "mini-market", "watercraft-pack",
    "space-kit", "mini-dungeon", "platformer-kit", "toy-car-kit", "blocky-characters", "animated-characters-1",
]
OUT = "assets/kenney"; UA = {"User-Agent": "Mozilla/5.0 (hawadeet-studio asset fetch)"}

def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120).read()

def glb_info(data):
    # bounding box from POSITION accessors (min/max), mesh count, uses textures?
    if data[:4] != b"glTF": return None
    n = struct.unpack_from("<I", data, 12)[0]; js = json.loads(data[20:20 + n])
    mn, mx = [1e9] * 3, [-1e9] * 3
    for m in js.get("meshes", []):
        for p in m.get("primitives", []):
            a = js["accessors"][p["attributes"]["POSITION"]]
            if "min" in a and "max" in a:
                mn = [min(mn[i], a["min"][i]) for i in range(3)]; mx = [max(mx[i], a["max"][i]) for i in range(3)]
    if mn[0] > mx[0]: return None
    tex = bool(js.get("images")); ext = [im.get("uri") for im in js.get("images", []) if im.get("uri")]
    return {"size": [round(mx[i] - mn[i], 3) for i in range(3)], "min": [round(v, 3) for v in mn], "tex": tex, "ext": ext}

catalog = {}; report = []
os.makedirs(OUT, exist_ok=True)
for slug in PACKS:
    try:
        html = get(f"https://kenney.nl/assets/{slug}").decode("utf-8", "ignore")
        m = re.findall(r'''["'(=]([^"'()\s<>]*?\.zip)''', html.replace('\\/', '/'))
        if not m:
            urls = sorted(set(re.findall(r'''[^"'\s<>()]*''' + re.escape(slug) + r'''[^"'\s<>()]*''', html)))
            dl = [re.sub(r'\s+', ' ', html[k.start() - 200:k.start() + 300]) for k in re.finditer('(?i)donat|onclick=.download|class=.download', html)][:3]
            dbg = ' | '.join(urls[:30]) + ' ## ' + ' ## '.join(dl)
            report.append(f"{slug}: no zip link :: {dbg}"); continue
        url = m[0] if m[0].startswith("http") else "https://kenney.nl" + m[0]
        z = zipfile.ZipFile(io.BytesIO(get(url))); count = 0
        names = z.namelist()
        glbs = [f for f in names if f.lower().endswith(".glb") and "/glb" in f.lower().replace(" ", "")] or [f for f in names if f.lower().endswith(".glb")]
        for f in glbs:
            data = z.read(f); info = glb_info(data)
            if not info: continue
            base = os.path.splitext(os.path.basename(f))[0]
            dst = os.path.join(OUT, slug, base + ".glb"); os.makedirs(os.path.dirname(dst), exist_ok=True)
            open(dst, "wb").write(data)
            for u in info["ext"]:  # external textures next to the GLB
                cand = [n for n in names if n.endswith("/" + u.split("/")[-1]) or n.endswith(u)]
                if cand:
                    tp = os.path.join(OUT, slug, u); os.makedirs(os.path.dirname(tp), exist_ok=True)
                    open(tp, "wb").write(z.read(cand[0]))
            catalog[f"{slug}/{base}"] = {"size": info["size"], "min": info["min"]}; count += 1
        lic = [n for n in names if os.path.basename(n).lower().startswith("license")]
        if lic: open(os.path.join(OUT, slug, "License.txt"), "wb").write(z.read(lic[0]))
        report.append(f"{slug}: {count} models")
    except Exception as e:
        report.append(f"{slug}: failed ({e})")
json.dump(catalog, open("assets/catalog.json", "w"), indent=0, sort_keys=True)
open("assets/REPORT.txt", "w").write("\n".join(report) + f"\nTOTAL {len(catalog)}\n")
print("\n".join(report)); print("TOTAL", len(catalog))
