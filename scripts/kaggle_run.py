# GitHub side: upload stills as a private Kaggle dataset, run kaggle/anim.py on a free GPU, wait, download the clips.
#   python scripts/kaggle_run.py <workdir with jobs.json + images> <outdir> <slug>
import json, os, shutil, subprocess, sys, time
work, outdir, slug = sys.argv[1], sys.argv[2], sys.argv[3]
U = os.environ["KAGGLE_USERNAME"].strip()
def k(*a, check=True):
    r = subprocess.run(["kaggle", *a], capture_output=True, text=True); print("kaggle", a[:2], r.returncode, (r.stdout + r.stderr).strip()[-600:], flush=True)
    if check and r.returncode: raise SystemExit("kaggle failed")
    return r.stdout + r.stderr
ds = f"{U}/hw-{slug}"
json.dump({"title": f"hw-{slug}", "id": ds, "licenses": [{"name": "CC0-1.0"}]}, open(os.path.join(work, "dataset-metadata.json"), "w"))
out = k("datasets", "create", "-p", work, "-q", check=False)   # private by default
if "already exists" in out.lower(): k("datasets", "version", "-p", work, "-m", "update", "-q")
time.sleep(30)
kd = "/tmp/kernel"; shutil.rmtree(kd, ignore_errors=True); os.makedirs(kd)
shutil.copy(os.path.join(os.path.dirname(__file__), "..", "kaggle", "anim.py"), kd)
json.dump({"id": f"{U}/hw-anim-{slug}", "title": f"hw-anim-{slug}", "code_file": "anim.py", "language": "python", "kernel_type": "script",
           "is_private": True, "enable_gpu": True, "enable_internet": True, "dataset_sources": [ds], "machine_shape": os.environ.get("KAGGLE_GPU", "NvidiaTeslaT4")},
          open(os.path.join(kd, "kernel-metadata.json"), "w"))
k("kernels", "push", "-p", kd)
start = time.time(); status = ""
while time.time() - start < float(os.environ.get("KAGGLE_WAIT", 5 * 3600)):
    time.sleep(60); status = k("kernels", "status", f"{U}/hw-anim-{slug}", check=False).lower()
    if any(x in status for x in ("complete", "error", "cancel")): break
os.makedirs(outdir, exist_ok=True); k("kernels", "output", f"{U}/hw-anim-{slug}", "-p", outdir, check=False)
log = [f for f in os.listdir(outdir) if f.endswith(".log")]
for f in log: print(open(os.path.join(outdir, f), errors="ignore").read()[-6000:])
print("status:", status.strip()[-200:]); print("files:", os.listdir(outdir))
