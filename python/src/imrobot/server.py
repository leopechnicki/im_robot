"""
Server-side verifier, HMAC utilities, replay guard, and proof-token issuer.

Mirrors ``src/server/`` from the JS SDK and produces byte-identical wire output
(HMAC hex, JWTs, base64url encoding) so a Python server can verify challenges
issued by the JS SDK, and vice-versa.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import dataclass
from typing import Any, Literal, Optional, TypedDict, Union

from .core import (
    SUPPORTED_DIFFICULTIES,
    SUSPICIOUS_THRESHOLD_MS,
    Challenge,
    Difficulty,
    Operation,
    SignedChallenge,
    execute_pipeline,
    fnv1a,
)

# ---------------------------------------------------------------------------
# HMAC / SHA-256 primitives
# ---------------------------------------------------------------------------


def hmac_sign(secret: str, message: str) -> str:
    """HMAC-SHA256, 64-char lowercase hex — matches JS ``hmacSign``."""
    mac = hmac.new(secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256)
    return mac.hexdigest()


def constant_time_equal(a: str, b: str) -> bool:
    """Compare two strings in constant time (any characters, not only ASCII)."""
    if not isinstance(a, str) or not isinstance(b, str):
        return False
    return hmac.compare_digest(
        a.encode("utf-8", "surrogatepass"), b.encode("utf-8", "surrogatepass")
    )


def hmac_verify(secret: str, message: str, signature: str) -> bool:
    """Constant-time HMAC verification — matches JS ``hmacVerify``."""
    expected = hmac_sign(secret, message)
    return constant_time_equal(expected, signature)


def sha256_hex(message: str) -> str:
    """SHA-256 hex digest of a UTF-8 string."""
    return hashlib.sha256(message.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# Challenge generator (server side)
# ---------------------------------------------------------------------------

_HEX_CHARS = "0123456789abcdef"


def _random_hex(length: int) -> str:
    return "".join(_HEX_CHARS[b % 16] for b in os.urandom(length))


def _random_int(low: int, high: int) -> int:
    """Inclusive [low, high]."""
    return secrets.randbelow(high - low + 1) + low


def _pick(arr: list[Any]) -> Any:
    return arr[_random_int(0, len(arr) - 1)]


def _default_ttl_ms(difficulty: Difficulty) -> int:
    return {"easy": 30_000, "medium": 20_000, "hard": 15_000}[difficulty]


def _nonce_length(difficulty: Difficulty) -> int:
    return {"easy": 4, "medium": 6, "hard": 8}[difficulty]


# Op factories mirror the JS ``challenge.ts`` list one-to-one.
# Since 1.1.0 the collapsing ops (length, vowel_count, char_code_sum,
# count_chars) are no longer generated: they made answers small and guessable.
# They still execute, so older challenges still verify.
def _easy_factories() -> list[Any]:
    return [
        lambda _val: {"op": "reverse"},
        lambda _val: {"op": "to_upper"},
        lambda _val: {"op": "to_lower"},
        lambda _val: {"op": "sort_chars"},
        lambda _val: {"op": "slice_alternate"},
        lambda _val: {"op": "atbash"},
    ]


def _medium_factories() -> list[Any]:
    def _substring(val: str) -> Operation:
        max_end = min(len(val), 16)
        if max_end < 5:
            return {"op": "reverse"}
        start = _random_int(0, max_end // 3)
        end = _random_int(start + 4, max_end)
        return {"op": "substring", "start": start, "end": end}

    return [
        *_easy_factories(),
        lambda _val: {"op": "base64_encode"},
        lambda _val: {"op": "rot13"},
        lambda _val: {"op": "hex_encode"},
        _substring,
        lambda _val: {"op": "consonant_extract"},
        lambda _val: {"op": "run_length_encode"},
        lambda _val: {"op": "caesar", "shift": _random_int(1, 25)},
    ]


def _hard_factories() -> list[Any]:
    def _replace(val: str) -> Operation:
        if not val:
            return {"op": "reverse"}
        idx = _random_int(0, len(val) - 1)
        return {"op": "replace", "search": val[idx], "replacement": _random_hex(1)}

    def _pad_start(val: str) -> Operation:
        return {"op": "pad_start", "length": max(len(val), 1) + _random_int(2, 6), "fill": _random_hex(1)}

    def _byte_xor(_val: str) -> Operation:
        key_len = _random_int(2, 8)
        return {"op": "byte_xor", "key": [_random_int(1, 255) for _ in range(key_len)]}

    return [
        *_medium_factories(),
        lambda _val: {"op": "repeat", "times": _random_int(2, 3)},
        _replace,
        _pad_start,
        lambda _val: {"op": "xor_encode", "key": _random_int(1, 127)},
        lambda _val: {"op": "fnv1a_hash"},
        lambda _val: {"op": "hash_chain", "rounds": _random_int(2, 5)},
        _byte_xor,
        lambda _val: {"op": "nibble_swap"},
        lambda _val: {"op": "bit_rotate", "bits": _random_int(1, 7)},
    ]


def _factories_for(difficulty: Difficulty) -> tuple[list[Any], tuple[int, int]]:
    if difficulty == "easy":
        return _easy_factories(), (2, 3)
    if difficulty == "medium":
        return _medium_factories(), (3, 5)
    return _hard_factories(), (5, 7)


def _has_surrogate(text: str) -> bool:
    r"""Same test as the JS ``/[\uD800-\uDFFF]/``: a surrogate code point, or an
    astral character (a surrogate pair in JS)."""
    return any(0xD800 <= ord(ch) <= 0xDFFF or ord(ch) > 0xFFFF for ch in text)


def _is_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _check_ttl(ttl: Optional[int]) -> Optional[int]:
    # expiresAt = timestamp + ttl is signed and verify() requires an int.
    if ttl is not None and (not _is_int(ttl) or ttl <= 0):
        raise ValueError("ImRobotVerifier: ttl must be a positive integer (milliseconds)")
    return ttl


def _well_typed(c: Any) -> bool:
    if not isinstance(c, dict):
        return False
    return (
        all(isinstance(c.get(k), str) for k in ("id", "verification", "difficulty", "seed", "hmac"))
        and isinstance(c.get("pipeline"), list)
        and _is_int(c.get("timestamp"))
        and _is_int(c.get("expiresAt"))
    )


def _build_pipeline(seed: str, difficulty: Difficulty, sha256: bool = False) -> list[Operation]:
    factories, (lo, hi) = _factories_for(difficulty)
    num_ops = _random_int(lo, hi)
    pipeline: list[Operation] = []
    current = seed
    # With sha256 on, exactly one real SHA-256 step goes in at a random position,
    # moved later while the value there holds surrogates. If no position is free
    # it goes last: still correct, both runtimes hash lone surrogates as U+FFFD.
    sha_at = _random_int(0, num_ops - 1) if sha256 else -1
    for i in range(num_ops):
        if i == sha_at and _has_surrogate(current):
            sha_at += 1
        if i == sha_at:
            op: Operation = {"op": "sha256"}
        else:
            op = _pick(factories)(current)
        nxt = execute_pipeline(current, [op])
        # An op that would shrink the value below _MIN_LIVE_LENGTH is swapped
        # for a reverse: a tiny value has a guessable hash (mirrors challenge.ts).
        if len(nxt) < _MIN_LIVE_LENGTH and op["op"] != "sha256":
            op = {"op": "reverse"}
            nxt = execute_pipeline(current, [op])
        pipeline.append(op)
        current = nxt
    if sha256 and not any(o["op"] == "sha256" for o in pipeline):
        pipeline.append({"op": "sha256"})
    # Every pipeline ends in a high-entropy step (since 1.1.0); FNV-1a because
    # every solver has it. A pipeline already ending in a hash keeps its ending.
    if pipeline[-1]["op"] not in HIGH_ENTROPY_TAILS:
        pipeline.append({"op": "fnv1a_hash"})
    return pipeline


#: Shortest value a generated step may leave behind (since 1.1.0).
_MIN_LIVE_LENGTH = 6

#: Ops whose output is a hash: a pipeline ending in one needs no extra tail.
HIGH_ENTROPY_TAILS = frozenset({"fnv1a_hash", "hash_chain", "sha256"})


def _now_ms() -> int:
    return int(time.time() * 1000)


def _generate_challenge(
    difficulty: Difficulty, ttl: Optional[int], _depth: int = 0, sha256: bool = False
) -> Challenge:
    if _depth > 10:
        raise RuntimeError("Failed to generate valid challenge")
    ttl_ms = ttl if ttl is not None else _default_ttl_ms(difficulty)
    visible_seed = _random_hex(16)
    nonce = _random_hex(_nonce_length(difficulty))
    seed = visible_seed + nonce
    pipeline = _build_pipeline(seed, difficulty, sha256)
    try:
        answer = execute_pipeline(seed, pipeline)
    except Exception:
        return _generate_challenge(difficulty, ttl, _depth + 1, sha256)
    if not answer or len(answer) == 0 or len(answer) > 10_000:
        return _generate_challenge(difficulty, ttl, _depth + 1, sha256)
    challenge_id = _random_hex(16)
    verification = fnv1a(f"{answer}:{challenge_id}")
    return {
        "version": 1,
        "id": challenge_id,
        "timestamp": _now_ms(),
        "ttl": ttl_ms,
        "difficulty": difficulty,
        "seed": seed,
        "visibleSeed": visible_seed,
        "nonce": nonce,
        "pipeline": pipeline,
        "verification": verification,
    }


# ---------------------------------------------------------------------------
# Replay guard
# ---------------------------------------------------------------------------


class ChallengeReplayGuard:
    """Interface for tracking used challenge IDs.

    Subclass or provide a duck-typed object with ``mark_used(challenge_id) -> bool``.
    Return ``True`` if the challenge was previously unused (accept), ``False`` if
    it's been seen before (reject as replay).
    """

    def mark_used(self, challenge_id: str) -> bool:  # pragma: no cover - interface
        raise NotImplementedError


class InMemoryReplayGuard(ChallengeReplayGuard):
    """Bounded in-memory replay guard (LRU-ish via insertion order).

    NOT safe for multi-process deployments — use Redis-backed guard for prod.
    """

    def __init__(self, capacity: int = 10_000) -> None:
        self._capacity = capacity
        self._seen: dict[str, int] = {}

    def mark_used(self, challenge_id: str) -> bool:
        if challenge_id in self._seen:
            return False
        self._seen[challenge_id] = _now_ms()
        if len(self._seen) > self._capacity:
            # drop oldest
            oldest_key = next(iter(self._seen))
            del self._seen[oldest_key]
        return True


class _SpentChallenges:
    """Built-in spent-id store for ``single_use``: id -> expiresAt.

    An id is kept until its challenge expires (after that the expiry check
    refuses it anyway); expired ids are swept as the dict grows, so no timer is
    needed. One process only: several workers need a shared ``replay_guard``.
    """

    def __init__(self) -> None:
        self._ids: dict[str, int] = {}
        self._sweep_at = 1024

    def mark_used(self, challenge_id: str, expires_at: int, now: int) -> bool:
        if challenge_id in self._ids:
            return False
        if len(self._ids) >= self._sweep_at:
            self._ids = {k: e for k, e in self._ids.items() if e >= now}
            self._sweep_at = max(1024, len(self._ids) * 2)
        self._ids[challenge_id] = expires_at
        return True


# ---------------------------------------------------------------------------
# VerifyResult
# ---------------------------------------------------------------------------


class VerifyResult(TypedDict, total=False):
    valid: bool
    reason: Literal[
        "expired", "invalid_hmac", "wrong_answer", "tampered", "replay", "too_fast", "too_slow"
    ]
    elapsed: int
    suspicious: bool


# ---------------------------------------------------------------------------
# Verifier
# ---------------------------------------------------------------------------

# Match JS JSON.stringify: no spaces, no non-ASCII escaping quirks. Use compact
# separators so the same message string is produced across runtimes.
_JSON_COMPACT_SEPARATORS = (",", ":")


def _canonical_pipeline_json(pipeline: list[Operation]) -> str:
    return json.dumps(pipeline, separators=_JSON_COMPACT_SEPARATORS, ensure_ascii=False)


class ImRobotVerifier:
    """Server-side verifier — mirrors the JS ``ImRobotVerifier`` class.

    Stateless: HMAC signature ensures integrity, no DB required.
    """

    def __init__(
        self,
        secret: str,
        *,
        difficulty: Difficulty = "medium",
        ttl: Optional[int] = None,
        replay_guard: Optional[ChallengeReplayGuard] = None,
        sha256: bool = False,
        min_solve_ms: int = 0,
        max_solve_ms: Optional[int] = None,
        single_use: bool = True,
    ) -> None:
        """``sha256``: put one real SHA-256 step in every pipeline (solvers older
        than 0.9 cannot run it). ``min_solve_ms`` / ``max_solve_ms``: timing gate,
        measured on the server clock from the HMAC-signed issue time.

        ``single_use`` (default ``True``, since 1.1.0): one answer per challenge.
        The first answer that passes the HMAC, expiry and timing checks spends
        the challenge, right or wrong; later answers get ``reason: "replay"``.
        Spent ids go to ``replay_guard`` when given, else to a built-in
        in-memory store (one process). ``single_use=False`` restores the 1.0
        behaviour: wrong answers may be retried, and ``replay_guard`` only
        records correct answers.
        """
        if not secret or len(secret.strip()) < 16:
            raise ValueError("ImRobotVerifier: secret must be at least 16 non-whitespace characters")
        if min_solve_ms < 0:
            raise ValueError("ImRobotVerifier: min_solve_ms must be >= 0")
        if max_solve_ms is not None and max_solve_ms <= min_solve_ms:
            raise ValueError("ImRobotVerifier: max_solve_ms must be greater than min_solve_ms")
        self._sha256 = sha256
        self._min_solve_ms = min_solve_ms
        self._max_solve_ms = max_solve_ms
        if difficulty not in SUPPORTED_DIFFICULTIES:
            raise ValueError(f"ImRobotVerifier: difficulty must be one of {SUPPORTED_DIFFICULTIES}")
        self._secret = secret
        self._difficulty: Difficulty = difficulty
        self._ttl = _check_ttl(ttl)
        self._replay_guard = replay_guard
        self._single_use = single_use
        self._spent = _SpentChallenges()

    def _build_signature_message(self, c: Any, expires_at: int) -> str:
        """HMAC message format v2 (imrobot 0.9), identical to the JS verifier.

        Covers every field verify() trusts: issue time (timing gate), seed and
        pipeline (answer re-execution), expiry and difficulty. Fields are joined
        with ':' unprefixed; safe because verify() only accepts integer times,
        id/seed/verification are hex, difficulty is a fixed word and the pipeline
        JSON comes last. Keep it that way, or move to a length-prefixed v3.
        """
        return ":".join(
            [
                "v2",
                str(c["id"]),
                str(c["verification"]),
                str(expires_at),
                str(c["difficulty"]),
                str(c["timestamp"]),
                str(c["seed"]),
                _canonical_pipeline_json(c["pipeline"]),
            ]
        )

    async def generate(
        self,
        *,
        difficulty: Optional[Difficulty] = None,
        ttl: Optional[int] = None,
    ) -> SignedChallenge:
        chosen_difficulty = difficulty or self._difficulty
        chosen_ttl = _check_ttl(ttl) if ttl is not None else self._ttl
        challenge = _generate_challenge(chosen_difficulty, chosen_ttl, sha256=self._sha256)
        expires_at = challenge["timestamp"] + challenge["ttl"]
        message = self._build_signature_message(challenge, expires_at)
        hmac_hex = hmac_sign(self._secret, message)
        signed: SignedChallenge = {
            **challenge,  # type: ignore[misc]
            "hmac": hmac_hex,
            "expiresAt": expires_at,
        }
        return signed

    async def verify(self, challenge: SignedChallenge, answer: str) -> VerifyResult:
        # 1. HMAC — challenge not tampered. Signed fields must have their real
        # types: "1700000000000" would sign like 1700000000000 and then break the
        # arithmetic below.
        if not _well_typed(challenge):
            return {"valid": False, "reason": "invalid_hmac"}
        try:
            message = self._build_signature_message(challenge, challenge["expiresAt"])
        except (KeyError, TypeError, ValueError):
            return {"valid": False, "reason": "invalid_hmac"}
        if not isinstance(answer, str) or not hmac_verify(
            self._secret, message, challenge.get("hmac")  # type: ignore[arg-type]
        ):
            return {"valid": False, "reason": "invalid_hmac"}

        # 2. Expiration
        now = _now_ms()
        if now > challenge["expiresAt"]:
            return {"valid": False, "reason": "expired"}

        # 3. Timing gate, server clock against the HMAC-signed issue time.
        elapsed = now - challenge["timestamp"]
        # Only when set: with the default 0, a slightly negative elapsed (clock
        # skew between instances) must not be refused.
        if self._min_solve_ms > 0 and elapsed < self._min_solve_ms:
            return {"valid": False, "reason": "too_fast", "elapsed": elapsed}
        if self._max_solve_ms is not None and elapsed > self._max_solve_ms:
            return {"valid": False, "reason": "too_slow", "elapsed": elapsed}

        # 4. Single use: spend the challenge before looking at the answer, so a
        # wrong guess cannot be followed by another one on the same challenge.
        if self._single_use:
            if self._replay_guard is not None:
                first = self._replay_guard.mark_used(challenge["id"])
            else:
                first = self._spent.mark_used(challenge["id"], challenge["expiresAt"], now)
            if not first:
                return {"valid": False, "reason": "replay"}

        # 5. Fast verification hash (HMAC-protected), constant time
        expected_verification = fnv1a(f"{answer}:{challenge['id']}")
        if not constant_time_equal(expected_verification, challenge["verification"]):
            return {"valid": False, "reason": "wrong_answer"}

        # 6. Re-execute pipeline
        try:
            expected_answer = execute_pipeline(challenge["seed"], challenge["pipeline"])
        except Exception:
            return {"valid": False, "reason": "tampered"}
        if not constant_time_equal(answer, expected_answer):
            return {"valid": False, "reason": "tampered"}

        # 1.0 behaviour (single_use=False): record only correct answers.
        if not self._single_use and self._replay_guard is not None:
            allowed = self._replay_guard.mark_used(challenge["id"])
            if not allowed:
                return {"valid": False, "reason": "replay"}

        return {
            "valid": True,
            "elapsed": elapsed,
            "suspicious": elapsed > SUSPICIOUS_THRESHOLD_MS,
        }


# ---------------------------------------------------------------------------
# Proof token (RFC 7519 JWT, HS256) — matches JS ``ProofTokenIssuer``
# ---------------------------------------------------------------------------


def _b64url_encode(data: Union[str, bytes]) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode_str(data: str) -> str:
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode((data + pad).encode("ascii")).decode("utf-8")


def _b64url_decode_bytes(data: str) -> bytes:
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode((data + pad).encode("ascii"))


_B64URL_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")


def _signature_segment_to_hex(segment: str) -> str:
    """Return the 64-char hex HMAC carried by a JWS signature segment.

    RFC 7515 form (issued in releases after 0.9.0, and by every standard JWT
    library): base64url of the 32 raw HMAC bytes. Legacy form (imrobot <= 0.9.0):
    base64url of the 64-char hex string; still accepted so tokens issued by
    older servers keep verifying.
    """
    if not set(segment) <= _B64URL_CHARS:
        raise ValueError("invalid base64url")
    raw = _b64url_decode_bytes(segment)
    if len(raw) == 32:
        return raw.hex()
    return raw.decode("utf-8")


class AgentProofToken(TypedDict, total=False):
    iss: str
    sub: str
    aud: Optional[str]
    iat: int
    nbf: int
    exp: int
    jti: str
    imr: dict[str, Any]


class ProofTokenVerifyResult(TypedDict, total=False):
    valid: bool
    payload: AgentProofToken
    keyId: str
    reason: Literal[
        "malformed",
        "invalid_signature",
        "expired",
        "not_yet_valid",
        "invalid_issuer",
        "unsupported_alg",
        "unknown_key",
    ]


MAX_CLOCK_SKEW_SEC = 300


@dataclass
class _PreviousSecret:
    key_id: str
    secret: str


class ProofTokenIssuer:
    """Issue and verify RFC 7519 JWTs (HS256) — cross-compatible with the JS SDK."""

    def __init__(
        self,
        secret: str,
        *,
        key_id: Optional[str] = None,
        previous_secrets: Optional[list[dict[str, str]]] = None,
        issuer: str = "imrobot",
        token_ttl_ms: int = 3_600_000,
        clock_skew_sec: int = 5,
    ) -> None:
        if not secret or len(secret.strip()) < 16:
            raise ValueError("ProofTokenIssuer: secret must be at least 16 non-whitespace characters")
        self._secret = secret
        self._key_id = key_id
        self._issuer = issuer
        self._token_ttl_ms = token_ttl_ms
        self._clock_skew_sec = max(0, min(MAX_CLOCK_SKEW_SEC, clock_skew_sec))
        self._secrets: dict[str, str] = {}
        if key_id:
            self._secrets[key_id] = secret
        for prev in previous_secrets or []:
            prev_secret = prev.get("secret") or ""
            prev_kid = prev.get("keyId") or prev.get("key_id") or ""
            if not prev_secret or len(prev_secret.strip()) < 16:
                raise ValueError(
                    f"ProofTokenIssuer: previous_secrets[{prev_kid}] must be at least 16 chars"
                )
            self._secrets[prev_kid] = prev_secret

    async def issue(
        self,
        *,
        agent_id: str,
        challenge_id: str,
        difficulty: Difficulty,
        solve_time_ms: int,
        suspicious: bool,
        audience: Optional[str] = None,
        turnstile_verified: Optional[bool] = None,
        web_bot_auth_verified: Optional[bool] = None,
    ) -> str:
        now_ms = _now_ms()
        now_sec = now_ms // 1000
        exp_sec = (now_ms + self._token_ttl_ms) // 1000
        jti = f"imr_{fnv1a(f'{challenge_id}:{now_ms}:{agent_id}')}"

        header: dict[str, str] = {"alg": "HS256", "typ": "JWT"}
        if self._key_id:
            header["kid"] = self._key_id

        imr: dict[str, Any] = {
            "challenge_id": challenge_id,
            "difficulty": difficulty,
            "solve_time_ms": solve_time_ms,
            "suspicious": suspicious,
            "version": 2,
        }
        if turnstile_verified is not None:
            imr["turnstile_verified"] = turnstile_verified
        if web_bot_auth_verified is not None:
            imr["web_bot_auth_verified"] = web_bot_auth_verified

        payload: dict[str, Any] = {
            "iss": self._issuer,
            "sub": agent_id,
            "iat": now_sec,
            "nbf": now_sec,
            "exp": exp_sec,
            "jti": jti,
            "imr": imr,
        }
        if audience is not None:
            payload["aud"] = audience

        header_b64 = _b64url_encode(json.dumps(header, separators=_JSON_COMPACT_SEPARATORS))
        payload_b64 = _b64url_encode(json.dumps(payload, separators=_JSON_COMPACT_SEPARATORS))
        signing_input = f"{header_b64}.{payload_b64}"

        # RFC 7515 section 5.1: the signature segment is base64url(raw HMAC
        # bytes), the same as PyJWT / jose / jsonwebtoken and the JS SDK.
        signature_hex = hmac_sign(self._secret, signing_input)
        signature_b64 = _b64url_encode(bytes.fromhex(signature_hex))

        return f"{signing_input}.{signature_b64}"

    async def verify(self, token: str) -> ProofTokenVerifyResult:
        parts = token.split(".")
        if len(parts) != 3:
            return {"valid": False, "reason": "malformed"}
        header_b64, payload_b64, signature_b64 = parts

        try:
            header = json.loads(_b64url_decode_str(header_b64))
        except Exception:
            return {"valid": False, "reason": "malformed"}

        if header.get("alg") != "HS256":
            return {"valid": False, "reason": "unsupported_alg"}

        candidate_secret = self._secret
        kid = header.get("kid")
        if kid:
            mapped = self._secrets.get(kid)
            if not mapped:
                return {"valid": False, "reason": "unknown_key", "keyId": kid}
            candidate_secret = mapped

        signing_input = f"{header_b64}.{payload_b64}"
        try:
            signature_hex = _signature_segment_to_hex(signature_b64)
        except Exception:
            return {"valid": False, "reason": "malformed"}

        if not hmac_verify(candidate_secret, signing_input, signature_hex):
            return {"valid": False, "reason": "invalid_signature", "keyId": kid}

        try:
            payload: AgentProofToken = json.loads(_b64url_decode_str(payload_b64))
        except Exception:
            return {"valid": False, "reason": "malformed"}

        now_sec = int(time.time())
        exp = payload.get("exp")
        if not isinstance(exp, int) or now_sec > exp + self._clock_skew_sec:
            return {"valid": False, "reason": "expired", "keyId": kid}
        nbf = payload.get("nbf")
        if isinstance(nbf, int) and now_sec + self._clock_skew_sec < nbf:
            return {"valid": False, "reason": "not_yet_valid", "keyId": kid}
        if payload.get("iss") != self._issuer:
            return {"valid": False, "reason": "invalid_issuer", "keyId": kid}

        return {"valid": True, "payload": payload, "keyId": kid}

    @staticmethod
    def decode_unsafe(token: str) -> Optional[AgentProofToken]:
        """Decode without verifying. For debugging only."""
        try:
            parts = token.split(".")
            if len(parts) != 3:
                return None
            return json.loads(_b64url_decode_str(parts[1]))
        except Exception:
            return None


def create_verifier(
    secret: str,
    *,
    difficulty: Difficulty = "medium",
    ttl: Optional[int] = None,
    replay_guard: Optional[ChallengeReplayGuard] = None,
    sha256: bool = False,
    min_solve_ms: int = 0,
    max_solve_ms: Optional[int] = None,
    single_use: bool = True,
) -> ImRobotVerifier:
    """Convenience wrapper matching the JS ``createVerifier`` factory."""
    return ImRobotVerifier(
        secret,
        difficulty=difficulty,
        ttl=ttl,
        replay_guard=replay_guard,
        sha256=sha256,
        min_solve_ms=min_solve_ms,
        max_solve_ms=max_solve_ms,
        single_use=single_use,
    )


def create_token_issuer(
    secret: str,
    *,
    key_id: Optional[str] = None,
    previous_secrets: Optional[list[dict[str, str]]] = None,
    issuer: str = "imrobot",
    token_ttl_ms: int = 3_600_000,
    clock_skew_sec: int = 5,
) -> ProofTokenIssuer:
    return ProofTokenIssuer(
        secret,
        key_id=key_id,
        previous_secrets=previous_secrets,
        issuer=issuer,
        token_ttl_ms=token_ttl_ms,
        clock_skew_sec=clock_skew_sec,
    )
