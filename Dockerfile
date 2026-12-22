FROM node:22-bookworm-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONUTF8=1 \
    PYTHON_BIN=/opt/kaggle-venv/bin/python

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
    && python3 -m venv /opt/kaggle-venv \
    && /opt/kaggle-venv/bin/pip install --no-cache-dir --upgrade pip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY requirements-kaggle.txt ./
RUN /opt/kaggle-venv/bin/pip install --no-cache-dir -r requirements-kaggle.txt

COPY . .

ENV NODE_ENV=production
CMD ["node", "server.js"]
