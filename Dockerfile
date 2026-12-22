FROM node:22-bookworm-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONUTF8=1 \
    PYTHON_BIN=/opt/kaggle-venv/bin/python \
    NODE_ENV=production \
    HOME=/var/lib/opencode/home \
    OPENCODE_WORKSPACE=/var/lib/opencode/workspaces/default \
    OPENCODE_INTERNAL_PORT=4096 \
    OPENCODE_WORKER_PORT=10001 \
    OPENCODE_WORKER_URL=http://127.0.0.1:10001
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates git curl \
    && python3 -m venv /opt/kaggle-venv \
    && /opt/kaggle-venv/bin/pip install --no-cache-dir --upgrade pip \
    && npm install --global @opencode/cli@latest \
    && mkdir -p /var/lib/opencode/home /var/lib/opencode/workspaces/default \
    && chown -R node:node /var/lib/opencode \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY requirements-kaggle.txt ./
RUN /opt/kaggle-venv/bin/pip install --no-cache-dir -r requirements-kaggle.txt

COPY . .
COPY opencode-worker/opencode.json /var/lib/opencode/workspaces/default/opencode.json

CMD ["node", "start.js"]
