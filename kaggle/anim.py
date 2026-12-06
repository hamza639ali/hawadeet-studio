# Runs on a free Kaggle GPU: animate each still in /kaggle/input/<dataset>/ into a short clip (Wan 2.2 TI2V-5B, Apache-2.0).
# Input: jobs.json [{name, image, prompt, frames}] + images. Output: /kaggle/working/<name>.mp4
import glob, json, os, subprocess, sys, time, traceback
t0 = time.time()
subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-U", "diffusers>=0.35", "transformers", "accelerate", "ftfy", "imageio-ffmpeg"], check=False)
import torch, numpy as np
from PIL import Image
from diffusers import WanPipeline, AutoencoderKLWan
from diffusers.utils import export_to_video
print("gpu:", torch.cuda.get_device_name(0) if torch.cuda.is_available() else None, torch.cuda.device_count(), "setup", round(time.time() - t0), "s", flush=True)
inp = [p for p in glob.glob("/kaggle/input/**/jobs.json", recursive=True)][0]; base = os.path.dirname(inp); jobs = json.load(open(inp))
cfg = jobs.get("cfg", {}); items = jobs["items"]
dtype = torch.float16
mid = "Wan-AI/Wan2.2-TI2V-5B-Diffusers"
vae = AutoencoderKLWan.from_pretrained(mid, subfolder="vae", torch_dtype=torch.float32)
pipe = WanPipeline.from_pretrained(mid, vae=vae, torch_dtype=dtype)
pipe.enable_model_cpu_offload()
print("loaded", round(time.time() - t0), "s", flush=True)
W, H = cfg.get("w", 480), cfg.get("h", 832); steps = cfg.get("steps", 20)
neg = "blurry, distorted face, extra limbs, deformed hands, text, watermark, static, frozen"
os.makedirs("/kaggle/working", exist_ok=True); done = []
for it in items:
    try:
        s = time.time(); img = Image.open(os.path.join(base, it["image"])).convert("RGB").resize((W, H))
        out = pipe(image=img, prompt=it["prompt"], negative_prompt=neg, height=H, width=W, num_frames=it.get("frames", 49), num_inference_steps=steps, guidance_scale=5.0).frames[0]
        arr = np.asarray(out); bad = bool(np.isnan(arr).any()) or float(arr.max()) == float(arr.min())
        export_to_video(out, f"/kaggle/working/{it['name']}.mp4", fps=24)
        print("clip", it["name"], round(time.time() - s), "s", "BAD" if bad else "ok", flush=True); done.append(it["name"])
    except Exception as e:
        print("clip", it["name"], "ERR", e); traceback.print_exc()
    if time.time() - t0 > cfg.get("budget", 3 * 3600): print("budget reached"); break
json.dump({"done": done, "secs": round(time.time() - t0)}, open("/kaggle/working/result.json", "w"))
print("total", round(time.time() - t0), "s")
