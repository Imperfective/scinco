# The reviewer demo: the bridge with BRIDGE_ADAPTER=demo (made-up content) and English speech-to-text. Nothing else.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
 && python3 -m venv /stt && /stt/bin/pip install --no-cache-dir faster-whisper \
 && rm -rf /var/lib/apt/lists/*
COPY bridge/package.json /app/package.json
COPY bridge/src /app/src
COPY bridge/stt /app/stt
COPY bridge/web /app/web
COPY deploy/demo/start.sh /app/start.sh
USER node
CMD ["sh", "/app/start.sh"]
