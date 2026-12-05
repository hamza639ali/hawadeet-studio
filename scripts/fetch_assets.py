# Bring the free Kenney 3D library (CC0 = public domain, free for commercial use) into assets/kenney/<kit>/
# and build assets/catalog.json (model name -> real size) for the AI director.
# Source: github.com/shorepine/kenney (a CC0 mirror of Kenney's all-in-1 pack, glb + textures).
import json, os, shutil, struct, subprocess, sys

SKIP = set((sys.argv[1] if len(sys.argv) > 1 else "").split(",")) - {""}
SRC = "/tmp/kenney"
if not os.path.isdir(SRC):
    subprocess.run(["git", "clone", "--depth", "1", "--filter=blob:none", "--sparse", "https://github.com/shorepine/kenney.git", SRC], check=True)
    subprocess.run(["git", "-C", SRC, "sparse-checkout", "set", "3d", "LICENSE.txt"], check=True)

def glb_info(path):
    data = open(path, "rb").read()
    if data[:4] != b"glTF": return None
    n = struct.unpack_from("<I", data, 12)[0]; js = json.loads(data[20:20 + n])
    mn, mx = [1e9] * 3, [-1e9] * 3
    for m in js.get("meshes", []):
        for p in m.get("primitives", []):
            a = js["accessors"][p["attributes"]["POSITION"]]
            if "min" in a: mn = [min(mn[i], a["min"][i]) for i in range(3)]; mx = [max(mx[i], a["max"][i]) for i in range(3)]
    if mn[0] > mx[0]: return None
    # node scale on roots (kits are mostly unscaled; good enough for a size hint)
    return [round(mx[i] - mn[i], 3) for i in range(3)]

OUT = "assets/kenney"; os.makedirs(OUT, exist_ok=True)
catalog, report = {}, []
for kit in sorted(os.listdir(os.path.join(SRC, "3d"))):
    src = os.path.join(SRC, "3d", kit)
    if not os.path.isdir(src) or kit in SKIP: continue
    dst = os.path.join(OUT, kit); shutil.rmtree(dst, ignore_errors=True); shutil.copytree(src, dst)
    n = 0
    for root, _, files in os.walk(dst):
        for f in files:
            if f.lower().endswith(".glb"):
                p = os.path.join(root, f); sz = glb_info(p)
                if sz: catalog[os.path.relpath(p, OUT)[:-4].replace(os.sep, "/")] = sz; n += 1
    report.append(f"{kit}: {n}")
shutil.copy(os.path.join(SRC, "LICENSE.txt"), os.path.join(OUT, "LICENSE.txt"))
kits_tsv = os.path.join(SRC, "3d", "kits.tsv")
if os.path.exists(kits_tsv): shutil.copy(kits_tsv, os.path.join(OUT, "kits.tsv"))
json.dump(catalog, open("assets/catalog.json", "w"), separators=(",", ":"), sort_keys=True)
du = subprocess.run(["du", "-sh", OUT], capture_output=True, text=True).stdout.strip()
open("assets/REPORT.txt", "w").write("\n".join(report) + f"\nTOTAL {len(catalog)} models, {du}\nSource: github.com/shorepine/kenney (Kenney, CC0)\n")
print("\n".join(report)); print("TOTAL", len(catalog), du)
