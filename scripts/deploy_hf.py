# Deploys the studio to a PRIVATE Hugging Face Space and copies the API keys into the Space's secrets.
import os
from huggingface_hub import HfApi

api = HfApi(token=os.environ["HF_TOKEN"])
user = api.whoami()["name"]
space = f"{user}/hawadeet-studio"
dataset = f"{user}/hawadeet-data"

api.create_repo(space, repo_type="space", space_sdk="docker", private=True, exist_ok=True)
api.create_repo(dataset, repo_type="dataset", private=True, exist_ok=True)

with open("/tmp/SPACE_README.md", "w", encoding="utf-8") as f:
    f.write("---\ntitle: Hawadeet Studio\nemoji: 🎬\ncolorFrom: yellow\ncolorTo: gray\nsdk: docker\napp_port: 7860\npinned: false\n---\n\nاستوديو حواديت 3D (خاص)\n")

api.upload_folder(
    folder_path=".", repo_id=space, repo_type="space",
    ignore_patterns=[".git/*", ".github/*", "episodes/*", "data/*", "inbox/*", "node_modules/*", "README.md", "*.zip"],
    commit_message="update studio",
)
api.upload_file(path_or_fileobj="/tmp/SPACE_README.md", path_in_repo="README.md", repo_id=space, repo_type="space")

for key in ["GROQ_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "HF_TOKEN"]:
    val = os.environ.get(key)
    if val:
        api.add_space_secret(space, key, val)
api.add_space_variable(space, "HF_DATASET", dataset)

url = f"https://huggingface.co/spaces/{space}"
print("Studio:", url)
summary = os.environ.get("GITHUB_STEP_SUMMARY")
if summary:
    with open(summary, "a", encoding="utf-8") as f:
        f.write(f"## الاستوديو اتحدّث ✓\n\nافتحه من هنا: {url}\n")
