# Smoke test: Cloudflare image generation (schnell + klein with reference) and Kaggle auth.
import base64, json, os, subprocess, sys, urllib.request, uuid
ACC, TOK = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip(), os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
os.makedirs("out", exist_ok=True)
print("secrets:", {k: bool(os.environ.get(k)) for k in ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "KAGGLE_API_TOKEN", "KAGGLE_USERNAME"]})
STYLE = ("high quality 3D animated feature film still, stylized cartoon characters with expressive faces, "
         "soft cinematic lighting, warm saturated colors, detailed environment, depth of field")

def cf_json(model, body):
    req = urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{ACC}/ai/run/{model}", data=json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {TOK}", "Content-Type": "application/json"})
    return json.loads(urllib.request.urlopen(req, timeout=120).read())

def cf_multipart(model, fields, files):
    b = uuid.uuid4().hex; parts = []
    for k, v in fields.items(): parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    for k, (fn, data) in files.items(): parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{fn}"\r\nContent-Type: image/jpeg\r\n\r\n'.encode() + data + b"\r\n")
    body = b"".join(parts) + f"--{b}--\r\n".encode()
    req = urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{ACC}/ai/run/{model}", data=body,
                                 headers={"Authorization": f"Bearer {TOK}", "Content-Type": f"multipart/form-data; boundary={b}"})
    return json.loads(urllib.request.urlopen(req, timeout=180).read())

def save(res, name):
    img = (res.get("result") or {}).get("image") or res.get("image")
    if not img: print(name, "NO IMAGE", str(res)[:400]); return None
    data = base64.b64decode(img); open(f"out/{name}.jpg", "wb").write(data); print(name, "ok", len(data)); return data

tests = {
 "salem": "Salem, a 40 year old Egyptian man, fish farmer, serious calm face, short black hair with grey temples, thick moustache, tanned skin, wearing a dark blue gallabiya, standing at a fish farm pond in the Nile delta at golden hour, full body",
 "hamdy": "Hamdy, a 30 year old Egyptian man, charming smile, neat beard, modern clothes: white shirt with rolled sleeves and sunglasses in pocket, standing next to a modern fish farm with aerators, Nile delta, full body",
}
ref = None
for name, p in tests.items():
    try:
        r = cf_json("@cf/black-forest-labs/flux-1-schnell", {"prompt": p + ", " + STYLE, "steps": 6, "width": 768, "height": 1344})
        d = save(r, "schnell_" + name); ref = ref or d
    except Exception as e: print("schnell", name, "ERR", e, getattr(e, "read", lambda: b"")()[:400])
for model in ["@cf/black-forest-labs/flux-2-klein-4b", "@cf/black-forest-labs/flux-2-klein-9b"]:
    try:
        r = cf_multipart(model, {"prompt": "Salem, a 40 year old Egyptian man, serious face, thick moustache, dark blue gallabiya, sitting at night in a small wooden office, reading a mysterious letter under a lamp, worried. " + STYLE, "width": "768", "height": "1344"}, {})
        save(r, model.split("/")[-1] + "_t2i")
        if ref:
            r = cf_multipart(model, {"prompt": "The same man from the reference image, same face and clothes, now sitting at night in a small wooden office reading a mysterious letter under a lamp, worried expression. " + STYLE, "width": "768", "height": "1344"}, {"input_image_0": ("ref.jpg", ref)})
            save(r, model.split("/")[-1] + "_ref")
    except Exception as e: print(model, "ERR", e, getattr(e, "read", lambda: b"")()[:500])
# Kaggle auth
try:
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "kaggle"], check=True)
    out = subprocess.run(["kaggle", "kernels", "list", "--mine", "-v"], capture_output=True, text=True, timeout=120)
    print("kaggle rc", out.returncode, (out.stdout + out.stderr)[-600:])
except Exception as e: print("kaggle ERR", e)
