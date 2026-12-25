#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
本地问答代理 + 静态服务器（答辩/离线环境用）

为什么需要它：浏览器的 key 一旦写进前端，就等于公开；而学校 API 又要求
Bearer 认证。所以把「调模型」这一步放到本机的小服务里，页面只跟同源的
/api/ask 说话，key 始终留在 config/api_key.txt（或环境变量）。

模型仍然只做一件事：把问题翻译成 12 个意图之一 + 槽位。所有数字由前端
在 platform.js 的记录上算，服务端不接触数据表。

用法：
    python app/serve.py                 # 默认 8090
    python app/serve.py --port 8100
    curl -s localhost:8090/api/health
"""
from __future__ import annotations

import json
import os
import sys
import time
from collections import defaultdict, deque
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP = Path(__file__).resolve().parent
ROOT = APP.parent
sys.path.insert(0, str(ROOT / "src"))

from llm_client import LLMError, MODEL, chat  # noqa: E402
from rag_index import answer as rag_answer  # noqa: E402

SPEC = json.loads((APP / "data" / "qa_prompt.js").read_text(encoding="utf-8")
                   .split("=", 1)[1].strip().rstrip(";"))
INTENTS = set(SPEC["intents"])
SYSTEM = SPEC["system"]
MAX_LEN = 200
# 限流阈值：答辩演示默认 5 次/分钟；测试时可用环境变量放开，避免用例之间互相挤占配额
MAX_PER_MIN = int(os.environ.get("QA_MAX_PER_MIN", "5"))
HITS: dict[str, deque] = defaultdict(deque)


def load_tracks() -> str:
    """题材枚举直接从 platform.js 取，免得提示词和页面各说各话。"""
    raw = (APP / "data" / "platform.js").read_text(encoding="utf-8")
    data = json.loads(raw.split("=", 1)[1].strip().rstrip(";"))
    return "、".join(t["k"] for t in data["meta"]["tracks"])


def system_prompt() -> str:
    return SYSTEM.replace("{{TRACKS}}", load_tracks())


def rate_ok(ip: str, bucket: str = "ask") -> bool:
    """每个端点独立计数：一个问题若先走翻译、再走 RAG，不该被算成两次消耗。"""
    now = time.time()
    q = HITS[f"{bucket}:{ip}"]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= MAX_PER_MIN:
        return False
    q.append(now)
    return True


def translate(question: str) -> dict:
    """调模型拿参数，校验后返回；任何异常都变成一句人话。"""
    q = (question or "").strip()[:MAX_LEN]
    if not q:
        return {"error": "empty", "message": "问题是空的。"}

    try:
        raw = chat(
            q,
            system=system_prompt(),
            temperature=0,
            max_tokens=256,
            json_mode=True,
        )
    except LLMError as exc:
        return {"error": "llm", "message": str(exc)}

    text = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    lo, hi = text.find("{"), text.rfind("}")
    if lo < 0 or hi <= lo:
        return {"error": "parse", "message": "模型没有返回 JSON。", "raw": text[:200]}
    try:
        obj = json.loads(text[lo:hi + 1])
    except ValueError:
        return {"error": "parse", "message": "模型返回的 JSON 不合法。", "raw": text[:200]}

    intent = str(obj.get("intent", "")).strip()
    if intent not in INTENTS:
        return {"error": "unknown_intent", "message": "没听懂这个问题。", "intent": intent}

    slots = obj.get("slots") if isinstance(obj.get("slots"), dict) else {}
    return {"intent": intent, "slots": slots, "model": MODEL}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP), **kwargs)

    def end_headers(self):
        # 改完 JS 刷新就能生效，省得跟浏览器缓存打架
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, payload: dict, code: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/health":
            self._json({"ok": True, "model": MODEL, "provider": "sztu"})
            return
        super().do_GET()

    def do_POST(self):
        if self.path not in ("/api/ask", "/api/rag"):
            self._json({"error": "not_found"}, 404)
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length > 4096:
            self._json({"error": "too_large", "message": "请求太大。"}, 413)
            return
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            self._json({"error": "bad_json"}, 400)
            return

        ip = self.client_address[0]
        bucket = "rag" if self.path == "/api/rag" else "ask"
        if not rate_ok(ip, bucket):
            self._json({"error": "rate", "message": "提问太频繁：每分钟最多 5 次。"}, 429)
            return

        # RAG：先在文档与事实卡里检索证据，再让模型带出处作答；检索不到就拒答
        if self.path == "/api/rag":
            self._json(rag_answer(body.get("q", "")))
            return

        result = translate(body.get("q", ""))
        self._json(result, 200 if "intent" in result else 200)


def main() -> None:
    port = 8090
    if "--port" in sys.argv:
        port = int(sys.argv[sys.argv.index("--port") + 1])
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"剧光问答代理已启动：http://127.0.0.1:{port}/index.html?view=oracle")
    print(f"模型：{MODEL}（key 读自环境变量或 config/api_key.txt）")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")


if __name__ == "__main__":
    main()
