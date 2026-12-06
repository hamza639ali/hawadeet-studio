# Private storage on Hugging Face (dataset repo) for the GitHub workflow.
# Voices, scenes and videos live ONLY here, never in the public GitHub repo.
#   python scripts/hf_io.py pull   <id> <dir>            -> input.json, voice.*, episode.json (+ title/script/notes .txt)
#   python scripts/hf_io.py chunks <id> <dir>            -> all rendered parts from tmp/
#   python scripts/hf_io.py push   <id> <file> [name]    -> upload one file into episodes/<id>/
#   python scripts/hf_io.py final  <id> <dir>            -> upload finished videos, clear tmp/
#   python scripts/hf_io.py state  <id> '<json>'         -> merge into state.json
#   python scripts/hf_io.py pushdir <id> <dir> <sub>     -> upload a folder into episodes/<id>/<sub>/
#   python scripts/hf_io.py sget   - <repo/path> <dest>  -> download any file (missing = skipped)
#   python scripts/hf_io.py sput   - <src> <repo/path>   -> upload any file (e.g. series/<sid>/<char>.jpg)
import json, os, shutil, sys, time
from huggingface_hub import HfApi, hf_hub_download, CommitOperationAdd, CommitOperationDelete

api = HfApi(token=os.environ["HF_TOKEN"])
DS = os.environ.get("HF_DATASET") or f"{api.whoami()['name']}/hawadeet-data"
cmd, eid = sys.argv[1], sys.argv[2]
base = f"episodes/{eid}"

def retry(fn, tries=5):
    for i in range(tries):
        try: return fn()
        except Exception as e:
            if i == tries - 1: raise
            print("retry:", e); time.sleep(5 + i * 5)

def files(prefix):
    return [f for f in api.list_repo_files(DS, repo_type="dataset") if f.startswith(prefix)]

def get(path, dest):
    p = retry(lambda: hf_hub_download(DS, path, repo_type="dataset", token=os.environ["HF_TOKEN"]))
    os.makedirs(os.path.dirname(dest) or ".", exist_ok=True); shutil.copy(p, dest)

if cmd == "pull":
    d = sys.argv[3]; os.makedirs(d, exist_ok=True)
    for f in files(base + "/"):
        n = f.split("/")[-1]
        if f.count("/") == 2 and (n in ("input.json", "episode.json") or n.startswith("voice.")): get(f, os.path.join(d, n))
    inp = json.load(open(os.path.join(d, "input.json"), encoding="utf-8"))
    for k in ("title", "script", "notes"):
        open(os.path.join(d, k + ".txt"), "w", encoding="utf-8").write(inp.get(k) or "")
    open(os.path.join(d, "titleOn.txt"), "w").write("1" if inp.get("titleOn") else "0")
    for f in files(base + "/shots/"): get(f, os.path.join(d, "shots", f.split("/")[-1]))
    for f in files(base + "/clips/"): get(f, os.path.join(d, "clips", f.split("/")[-1]))
elif cmd == "chunks":
    d = sys.argv[3]; os.makedirs(d, exist_ok=True)
    for f in files(base + "/tmp/"): get(f, os.path.join(d, f.split("/")[-1]))
elif cmd == "push":
    src = sys.argv[3]; name = sys.argv[4] if len(sys.argv) > 4 else os.path.basename(src)
    retry(lambda: api.upload_file(path_or_fileobj=src, path_in_repo=f"{base}/{name}", repo_id=DS, repo_type="dataset", commit_message=f"{eid}: {name}"))
elif cmd == "final":
    d = sys.argv[3]
    ops = [CommitOperationAdd(path_in_repo=f"{base}/{n}", path_or_fileobj=os.path.join(d, n)) for n in os.listdir(d) if n.endswith((".mp4", ".srt", ".json"))]
    ops += [CommitOperationDelete(path_in_repo=f) for f in files(base + "/tmp/")]
    retry(lambda: api.create_commit(DS, repo_type="dataset", operations=ops, commit_message=f"{eid}: done"))
elif cmd == "pushdir":
    d, sub = sys.argv[3], sys.argv[4]
    ops = [CommitOperationAdd(path_in_repo=f"{base}/{sub}/{n}", path_or_fileobj=os.path.join(d, n)) for n in sorted(os.listdir(d)) if os.path.isfile(os.path.join(d, n))]
    if ops: retry(lambda: api.create_commit(DS, repo_type="dataset", operations=ops, commit_message=f"{eid}: {sub}"))
elif cmd == "sget":
    src, dest = sys.argv[3], sys.argv[4]
    if src in api.list_repo_files(DS, repo_type="dataset"): get(src, dest)
    else: print("missing", src)
elif cmd == "sput":
    src, dst = sys.argv[3], sys.argv[4]
    retry(lambda: api.upload_file(path_or_fileobj=src, path_in_repo=dst, repo_id=DS, repo_type="dataset", commit_message=f"put {dst}"))
elif cmd == "state":
    patch = json.loads(sys.argv[3]); st = {}
    try: get(f"{base}/state.json", "/tmp/state.json"); st = json.load(open("/tmp/state.json", encoding="utf-8"))
    except Exception: pass
    st.update(patch); st["updated"] = int(time.time() * 1000)
    open("/tmp/state.json", "w", encoding="utf-8").write(json.dumps(st, ensure_ascii=False))
    retry(lambda: api.upload_file(path_or_fileobj="/tmp/state.json", path_in_repo=f"{base}/state.json", repo_id=DS, repo_type="dataset", commit_message=f"{eid}: state"))
print("ok", cmd, eid)
