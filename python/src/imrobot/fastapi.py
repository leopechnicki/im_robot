"""
FastAPI / Starlette middleware for imrobot — the Python mirror of
``imrobot/hono`` and ``imrobot/next``.

Usage:

.. code-block:: python

    from fastapi import FastAPI, Depends
    from imrobot import ImRobotVerifier, ProofTokenIssuer
    from imrobot.fastapi import create_imrobot_router, require_agent

    app = FastAPI()
    secret = os.environ["IMROBOT_SECRET"]

    # Mount /imrobot/challenge and /imrobot/verify
    router = create_imrobot_router(secret=secret)
    app.include_router(router, prefix="/imrobot")

    # Protect a route with a proof token dependency
    @app.get("/api/agent-data", dependencies=[Depends(require_agent(secret=secret))])
    def agent_only():
        return {"secret": "only bots see this"}

FastAPI/Starlette are imported lazily so ``imrobot`` remains dep-free for
consumers that only use the solver/verifier.
"""

from __future__ import annotations

import time
from typing import Any, Awaitable, Callable, Optional, Union

from .core import fnv1a
from .server import (
    ChallengeReplayGuard,
    Difficulty,
    ImRobotVerifier,
    ProofTokenIssuer,
    SignedChallenge,
)

DEFAULT_PROOF_HEADER = "X-Agent-Proof"
DEFAULT_ISSUER = "imrobot"
DEFAULT_TOKEN_TTL_MS = 3_600_000
#: Rate limit the router applies when ``rate_limit`` is not given (since 1.1.0).
DEFAULT_RATE_LIMIT: dict[str, int] = {"window_ms": 60_000, "max_requests": 30}


class _FixedWindowLimiter:
    """Per-key fixed-window counter, in memory (one process)."""

    def __init__(self, window_ms: int, max_requests: int) -> None:
        if window_ms <= 0 or max_requests <= 0:
            raise ValueError("rate_limit: window_ms and max_requests must be positive")
        self.window_ms = window_ms
        self.max_requests = max_requests
        self._windows: dict[str, tuple[int, int]] = {}

    def allow(self, key: str) -> tuple[bool, int]:
        """Count one request; return (allowed, seconds until the window resets)."""
        now = int(time.time() * 1000)
        start, count = self._windows.get(key, (now, 0))
        if now - start >= self.window_ms:
            start, count = now, 0
        if len(self._windows) > 10_000:
            self._windows = {
                k: v for k, v in self._windows.items() if now - v[0] < self.window_ms
            }
        count += 1
        self._windows[key] = (start, count)
        retry_after = max(1, -(-(start + self.window_ms - now) // 1000))
        return count <= self.max_requests, retry_after


def _default_agent_id(_request: Any, challenge: SignedChallenge) -> str:
    return f"agent_{fnv1a(challenge['id'] + ':' + str(challenge['timestamp']))}"


def _import_fastapi() -> Any:
    try:
        import fastapi as _fastapi  # type: ignore[import-not-found]
        from fastapi import responses as _responses  # type: ignore[import-not-found]
    except ImportError as exc:  # pragma: no cover
        raise ImportError(
            "FastAPI is required for imrobot.fastapi. Install with: pip install 'imrobot[fastapi]'"
        ) from exc
    return _fastapi, _responses


def create_imrobot_router(
    *,
    secret: str,
    difficulty: Difficulty = "medium",
    ttl: Optional[int] = None,
    replay_guard: Optional[ChallengeReplayGuard] = None,
    proof_header: str = DEFAULT_PROOF_HEADER,
    issuer_name: str = DEFAULT_ISSUER,
    token_ttl_ms: int = DEFAULT_TOKEN_TTL_MS,
    agent_id_from: Optional[Callable[[Any, SignedChallenge], str]] = None,
    single_use: bool = True,
    rate_limit: Union[dict[str, int], bool, None] = None,
) -> Any:
    """Build a FastAPI ``APIRouter`` with GET /challenge and POST /verify.

    Since 1.1.0 both are on by default:

    - ``single_use``: one answer per challenge (a wrong answer spends it).
    - ``rate_limit``: per client IP, ``{"window_ms": 60000, "max_requests": 30}``
      over both routes together (429 with ``Retry-After`` beyond it). Pass your
      own dict, or ``False`` to turn it off. The IP is ``request.client.host``;
      behind a proxy run uvicorn with ``--proxy-headers`` so that is the real
      client. In memory, per process.
    """
    _fastapi, _responses = _import_fastapi()
    APIRouter = _fastapi.APIRouter
    Request = _fastapi.Request
    JSONResponse = _responses.JSONResponse

    verifier = ImRobotVerifier(
        secret=secret,
        difficulty=difficulty,
        ttl=ttl,
        replay_guard=replay_guard,
        single_use=single_use,
    )
    if rate_limit is None or rate_limit is True:
        limit_cfg: Optional[dict[str, int]] = DEFAULT_RATE_LIMIT
    elif rate_limit is False:
        limit_cfg = None
    else:
        limit_cfg = rate_limit
    limiter = (
        _FixedWindowLimiter(
            int(limit_cfg.get("window_ms", 60_000)), int(limit_cfg.get("max_requests", 30))
        )
        if limit_cfg
        else None
    )

    def _throttled(request: Any) -> Any:
        if limiter is None:
            return None
        client = getattr(request, "client", None)
        key = getattr(client, "host", None) or "unknown"
        allowed, retry_after = limiter.allow(key)
        if allowed:
            return None
        return JSONResponse(
            status_code=429,
            content={"valid": False, "reason": "rate_limited", "retryAfter": retry_after},
            headers={"Retry-After": str(retry_after)},
        )
    token_issuer = ProofTokenIssuer(secret=secret, issuer=issuer_name, token_ttl_ms=token_ttl_ms)
    resolve_agent_id = agent_id_from or _default_agent_id

    router = APIRouter()

    async def challenge_route(request) -> Any:
        blocked = _throttled(request)
        if blocked is not None:
            return blocked
        signed = await verifier.generate()
        return signed

    async def verify_route(request) -> Any:
        blocked = _throttled(request)
        if blocked is not None:
            return blocked
        try:
            body = await request.json()
        except Exception:
            return JSONResponse(status_code=400, content={"valid": False, "reason": "invalid_json"})
        challenge_obj = body.get("challenge") if isinstance(body, dict) else None
        answer = body.get("answer") if isinstance(body, dict) else None
        if not challenge_obj or not isinstance(answer, str):
            return JSONResponse(
                status_code=400, content={"valid": False, "reason": "missing_fields"}
            )
        result = await verifier.verify(challenge_obj, answer)
        if not result.get("valid"):
            return JSONResponse(status_code=400, content=result)
        token = await token_issuer.issue(
            agent_id=resolve_agent_id(request, challenge_obj),
            challenge_id=challenge_obj["id"],
            difficulty=challenge_obj["difficulty"],
            solve_time_ms=result.get("elapsed", 0),
            suspicious=result.get("suspicious", False),
        )
        response = JSONResponse(content={**result, "proofToken": token})
        response.headers[proof_header] = token
        return response

    # Explicit annotation binding so FastAPI DI treats `request` as the
    # Request object (not a body model). Closure-scoped imports would
    # otherwise be invisible to FastAPI's signature inspection.
    challenge_route.__annotations__["request"] = Request
    verify_route.__annotations__["request"] = Request
    router.add_api_route("/challenge", challenge_route, methods=["GET"])
    router.add_api_route("/verify", verify_route, methods=["POST"])

    return router


def require_agent(
    *,
    secret: str,
    header_name: str = DEFAULT_PROOF_HEADER,
    issuer_name: str = DEFAULT_ISSUER,
    clock_skew_sec: int = 5,
    key_id: Optional[str] = None,
    previous_secrets: Optional[list[dict[str, str]]] = None,
    bypass: Optional[Callable[[Any], Awaitable[bool]]] = None,
    web_bot_auth: Optional[Any] = None,
    web_bot_auth_accept: Optional[Callable[[Any], Any]] = None,
) -> Callable[..., Awaitable[dict[str, Any]]]:
    """FastAPI dependency that enforces a valid ``X-Agent-Proof`` token.

    Returns the decoded JWT payload as a dict — inject with ``Depends``.

    ``web_bot_auth``: an :class:`imrobot.web_bot_auth.WebBotAuthVerifier`. A request
    carrying a valid Web Bot Auth signature (draft-ietf-webbotauth-httpsig-protocol-01)
    skips the proof token; the dependency then returns
    ``{"agent_verified": True, "web_bot_auth": {...}}`` and sets
    ``request.state.web_bot_auth``. Everything else needs a proof token as before,
    and the 401 carries ``Accept-Signature``. ``web_bot_auth_accept(result)`` can
    veto a verified agent (sync or async).
    """
    _fastapi, _ = _import_fastapi()
    HTTPException = _fastapi.HTTPException
    Request = _fastapi.Request

    token_issuer = ProofTokenIssuer(
        secret=secret,
        issuer=issuer_name,
        clock_skew_sec=clock_skew_sec,
        key_id=key_id,
        previous_secrets=previous_secrets,
    )

    challenge_headers: Optional[dict[str, str]] = None
    if web_bot_auth is not None:
        from .web_bot_auth import WEB_BOT_AUTH_ACCEPT_SIGNATURE

        challenge_headers = {"Accept-Signature": WEB_BOT_AUTH_ACCEPT_SIGNATURE}
        if getattr(web_bot_auth, "authorities", None) is None:
            import warnings

            warnings.warn(
                "imrobot: web_bot_auth verifier without `authorities`: a signature an agent "
                "made for another site can be replayed here with a spoofed Host header. "
                'Pass WebBotAuthVerifier(authorities=["your.host"], ...).',
                stacklevel=2,
            )

    async def _dep(request: Any) -> dict[str, Any]:
        # `request` is a starlette/FastAPI Request. We use Any here (not
        # Request) because the FastAPI import is closure-scoped for optional
        # peer dependency — mypy can't see the type in the outer scope.
        if bypass is not None:
            skip = await bypass(request)
            if skip:
                return {"agent_verified": True, "bypassed": True}
        if web_bot_auth is not None:
            from dataclasses import asdict

            from .web_bot_auth import evaluate_web_bot_auth, signed_request_from_starlette

            skip_challenge, wba = await evaluate_web_bot_auth(
                web_bot_auth, signed_request_from_starlette(request), web_bot_auth_accept
            )
            request.state.web_bot_auth = wba
            if skip_challenge:
                return {"agent_verified": True, "web_bot_auth": asdict(wba)}
        token = request.headers.get(header_name)
        if not token:
            raise HTTPException(
                status_code=401,
                detail={
                    "error": "agent_proof_required",
                    "message": f"Missing {header_name} header — call /imrobot/verify first.",
                },
                headers=challenge_headers,
            )
        result = await token_issuer.verify(token)
        if not result.get("valid") or "payload" not in result:
            raise HTTPException(
                status_code=401,
                detail={
                    "error": "agent_proof_invalid",
                    "reason": result.get("reason", "unknown"),
                },
            )
        return dict(result["payload"])

    # Explicit annotation binding so FastAPI's DI knows this parameter is
    # the request object, not a body model — same fix pattern as verify_route.
    _dep.__annotations__["request"] = Request
    return _dep
