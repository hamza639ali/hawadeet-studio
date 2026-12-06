# Make a private test episode from an existing one's voice (first N seconds), for pipeline checks.
import json, os, subprocess, sys, time
from huggingface_hub import HfApi, hf_hub_download
src, dst, secs, style = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
api = HfApi(token=os.environ["HF_TOKEN"]); DS = f"{api.whoami()['name']}/hawadeet-data"
voice = [f for f in api.list_repo_files(DS, repo_type="dataset") if f.startswith(f"episodes/{src}/voice.")][0]
p = hf_hub_download(DS, voice, repo_type="dataset", token=os.environ["HF_TOKEN"])
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", p, "-t", secs, "/tmp/v.mp3"], check=True)
inp = {"title": "تجربة مسلسل", "titleOn": False, "format": "short", "style": style, "series": "naheya", "sfx": True, "music": True,
       "notes": "Test: show Salem and Hamdy at their fish farms in the Nile delta; alternate between them.", "audio": "voice.mp3"}
open("/tmp/input.json", "w").write(json.dumps(inp, ensure_ascii=False))
open("/tmp/state.json", "w").write(json.dumps({"status": "queued", "title": inp["title"], "step": 0, "created": int(time.time() * 1000)}, ensure_ascii=False))
for f, n in [("/tmp/v.mp3", "voice.mp3"), ("/tmp/input.json", "input.json"), ("/tmp/state.json", "state.json")]:
    api.upload_file(path_or_fileobj=f, path_in_repo=f"episodes/{dst}/{n}", repo_id=DS, repo_type="dataset", commit_message=f"{dst}: test")
print("ok", dst)
