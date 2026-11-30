"""Синхронный HTTP-клиент к приложению FastAPI для тестов.

Starlette 0.27 зовёт `httpx.Client(app=...)`, чего httpx 0.28 уже не принимает,
поэтому `TestClient` в этом окружении не работает. Здесь тот же удобный
синхронный вызов, но через `ASGITransport`, который поддерживается.
"""
import asyncio

import httpx

BASE = "http://test"


class ASGIClient:
    """Вызовы к приложению без сети: каждый запрос — свой прогон событийного цикла."""

    def __init__(self, app, base_url: str = BASE, timeout: float = 30.0):
        self._app = app
        self._base_url = base_url
        self._timeout = timeout

    def request(self, method: str, url: str, **kwargs) -> httpx.Response:
        async def run() -> httpx.Response:
            transport = httpx.ASGITransport(app=self._app)
            async with httpx.AsyncClient(
                transport=transport, base_url=self._base_url, timeout=self._timeout
            ) as client:
                return await client.request(method, url, **kwargs)

        return asyncio.run(run())

    def get(self, url: str, **kwargs) -> httpx.Response:
        return self.request("GET", url, **kwargs)

    def post(self, url: str, **kwargs) -> httpx.Response:
        return self.request("POST", url, **kwargs)

    def delete(self, url: str, **kwargs) -> httpx.Response:
        return self.request("DELETE", url, **kwargs)
