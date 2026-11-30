"""Defaults that changed in 1.1.0: one answer per challenge, router rate limit."""

from __future__ import annotations

import pytest

from imrobot import solve_challenge
from imrobot.server import ImRobotVerifier, InMemoryReplayGuard, _SpentChallenges

SECRET = "s" * 32


class TestSingleUse:
    async def test_second_correct_answer_is_a_replay(self) -> None:
        v = ImRobotVerifier(SECRET)
        c = await v.generate()
        a = solve_challenge(c)
        assert (await v.verify(c, a))["valid"] is True
        assert await v.verify(c, a) == {"valid": False, "reason": "replay"}

    async def test_wrong_answer_spends_the_challenge(self) -> None:
        v = ImRobotVerifier(SECRET)
        c = await v.generate()
        assert (await v.verify(c, "1"))["reason"] == "wrong_answer"
        assert await v.verify(c, solve_challenge(c)) == {"valid": False, "reason": "replay"}

    async def test_given_guard_records_the_wrong_answer(self) -> None:
        guard = InMemoryReplayGuard()
        v = ImRobotVerifier(SECRET, replay_guard=guard)
        c = await v.generate()
        assert (await v.verify(c, "1"))["reason"] == "wrong_answer"
        assert guard.mark_used(c["id"]) is False  # already spent

    async def test_tampered_challenge_does_not_spend_the_real_one(self) -> None:
        v = ImRobotVerifier(SECRET)
        c = await v.generate()
        forged = {**c, "hmac": "0" * 64}
        assert (await v.verify(forged, "1"))["reason"] == "invalid_hmac"
        assert (await v.verify(c, solve_challenge(c)))["valid"] is True

    async def test_single_use_false_keeps_1_0_behaviour(self) -> None:
        v = ImRobotVerifier(SECRET, single_use=False)
        c = await v.generate()
        assert (await v.verify(c, "1"))["reason"] == "wrong_answer"
        a = solve_challenge(c)
        assert (await v.verify(c, a))["valid"] is True
        assert (await v.verify(c, a))["valid"] is True

    def test_spent_store_sweeps_expired_ids(self) -> None:
        store = _SpentChallenges()
        for i in range(1024):
            assert store.mark_used(f"old{i}", expires_at=100, now=50)
        # the 1025th insert at now=200 sweeps every expired id
        assert store.mark_used("new", expires_at=300, now=200)
        assert len(store._ids) == 1
        assert store.mark_used("new", expires_at=300, now=210) is False


fastapi = pytest.importorskip("fastapi")
httpx = pytest.importorskip("httpx")

from fastapi import FastAPI  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from imrobot.fastapi import create_imrobot_router  # noqa: E402


def _app(**kw: object) -> FastAPI:
    app = FastAPI()
    app.include_router(create_imrobot_router(secret=SECRET, difficulty="easy", **kw), prefix="/r")
    return app


class TestRouterRateLimit:
    async def test_on_by_default_30_per_minute(self) -> None:
        async with AsyncClient(transport=ASGITransport(app=_app()), base_url="http://t") as c:
            codes = [(await c.get("/r/challenge")).status_code for _ in range(31)]
        assert codes[:30] == [200] * 30
        assert codes[30] == 429

    async def test_429_carries_retry_after(self) -> None:
        app = _app(rate_limit={"window_ms": 60_000, "max_requests": 1})
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            await c.get("/r/challenge")
            r = await c.post("/r/verify", json={"challenge": {}, "answer": "x"})
        assert r.status_code == 429
        assert int(r.headers["retry-after"]) >= 1
        assert r.json()["reason"] == "rate_limited"

    async def test_rate_limit_false_turns_it_off(self) -> None:
        async with AsyncClient(
            transport=ASGITransport(app=_app(rate_limit=False)), base_url="http://t"
        ) as c:
            codes = {(await c.get("/r/challenge")).status_code for _ in range(40)}
        assert codes == {200}

    async def test_router_spends_a_challenge_on_a_wrong_answer(self) -> None:
        async with AsyncClient(transport=ASGITransport(app=_app()), base_url="http://t") as c:
            ch = (await c.get("/r/challenge")).json()
            wrong = await c.post("/r/verify", json={"challenge": ch, "answer": "1"})
            right = await c.post(
                "/r/verify", json={"challenge": ch, "answer": solve_challenge(ch)}
            )
        assert wrong.json()["reason"] == "wrong_answer"
        assert right.json()["reason"] == "replay"
