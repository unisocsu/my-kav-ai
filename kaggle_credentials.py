#!/usr/bin/env python3
"""Mint short-lived Kaggle Model Proxy credentials for the Node.js service.

The Kaggle CLI writes its generated values to a temporary .env file. Nothing
containing a proxy key is persisted in the repository or printed to the logs.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from dotenv import dotenv_values


def main() -> int:
    token = (os.environ.get("KAGGLE_API_TOKEN") or "").strip()
    if not token:
        print(json.dumps({"ok": False, "error": "KAGGLE_API_TOKEN is not configured"}))
        return 2

    with tempfile.TemporaryDirectory(prefix="kaggle-model-proxy-") as temp:
        workdir = Path(temp)
        env = os.environ.copy()
        env["KAGGLE_API_TOKEN"] = token
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        try:
            proc = subprocess.run(
                [sys.executable, "-m", "kaggle", "benchmarks", "init", "-y"],
                cwd=workdir,
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=240,
                check=False,
            )
        except subprocess.TimeoutExpired:
            print(json.dumps({"ok": False, "error": "Kaggle credential initialization timed out"}))
            return 1
        except Exception as exc:
            print(json.dumps({"ok": False, "error": "Could not run Kaggle CLI: " + type(exc).__name__}))
            return 1

        generated = dotenv_values(workdir / ".env")
        url = str(generated.get("MODEL_PROXY_URL") or "").strip()
        key = str(generated.get("MODEL_PROXY_API_KEY") or "").strip()
        if not url or not key:
            # Never echo CLI output: it may contain sensitive information.
            detail = (proc.stderr or proc.stdout or "").lower()
            if "unauthorized" in detail or "authentication" in detail or "token" in detail:
                error = "Kaggle authentication failed; check KAGGLE_API_TOKEN"
            else:
                error = "Kaggle CLI did not produce Model Proxy credentials (exit " + str(proc.returncode) + ")"
            print(json.dumps({"ok": False, "error": error}))
            return 1

        result = {
            "ok": True,
            "url": url,
            "apiKey": key,
            "expiry": str(generated.get("MODEL_PROXY_EXPIRY_TIME") or "").strip(),
            "models": [m.strip() for m in str(generated.get("LLMS_AVAILABLE") or "").split(",") if m.strip()],
            "defaultModel": str(generated.get("LLM_DEFAULT") or "").strip(),
        }
        print(json.dumps(result, ensure_ascii=False))
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
