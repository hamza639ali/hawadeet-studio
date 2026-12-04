# Hawadeet 3D Studio — runs as a private Hugging Face Space (Docker)
FROM node:20-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3-pip mesa-vulkan-drivers fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*
RUN pip3 install --break-system-packages --no-cache-dir faster-whisper

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund && npx playwright install --with-deps chromium && chmod -R 777 /ms-playwright

COPY . .
RUN mkdir -p /app/data/episodes && chmod -R 777 /app/data

ENV PORT=7860 LOCAL_WHISPER=1 HF_HOME=/tmp/hf XDG_CACHE_HOME=/tmp/cache
EXPOSE 7860
CMD ["node", "server.js"]
