"""Install the BUILT imrobot wheel / sdist the way PyPI users do and use it.

Each scenario gets a fresh venv (no editable install, no source tree on
sys.path), installs the artifact (with one extra at a time) and runs a probe
that imports the package from site-packages and exercises it:

  base       wheel, no extras: import, version, py.typed, verifier + proof-token
             round trip, gate.pass_gate against a local imrobot site, optional
             modules fail with ImportError instead of breaking `import imrobot`
  fastapi    wheel[fastapi]: router + require_agent in a real FastAPI app
  wba        wheel[wba]: generate_agent_key -> sign_request -> WebBotAuthVerifier
  langchain  wheel[langchain]: tools pass the local gate + solve a challenge
  crewai     wheel[crewai]: same through the CrewAI tools (heavy: one CI leg)
  sdist      the sdist, no extras: import + round trip

Usage:  python python/scripts/wheel_smoke.py --dist python/dist [--scenarios base,fastapi,...] [--jobs 4]
Exit 0 only when every scenario passed. Release gate: .github/workflows/release-gate.yml.
"""

from __future__ import annotations

import argparse
import glob
import os
import subprocess
import sys
import tempfile
import venv
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ALL = ["base", "fastapi", "wba", "langchain", "sdist"]
EXTRA_REQS = {"fastapi": ["httpx>=0.27"]}  # TestClient transport, not part of the extra
SECRET = "consumer-smoke-secret-0123456789abcdef"


# --------------------------------------------------------------------------- probe
# Runs INSIDE the scenario venv (python -I wheel_smoke.py --probe <scenario>).


def _site():  # a small real imrobot site on 127.0.0.1, served by the installed package
    import asyncio
    import json
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    from imrobot import ImRobotVerifier, ProofTokenIssuer

    verifier = ImRobotVerifier(SECRET, difficulty="easy")
    issuer = ProofTokenIssuer(SECRET)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args) -> None:
            pass

        def _send(self, status: int, body) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            if self.path.split("?")[0] == "/imrobot/challenge":
                return self._send(200, asyncio.run(verifier.generate()))
            return self._send(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.path != "/imrobot/verify":
                return self._send(404, {"error": "not found"})
            result = asyncio.run(verifier.verify(body["challenge"], body["answer"]))
            if not result.get("valid"):
                return self._send(400, result)
            token = asyncio.run(
                issuer.issue(
                    agent_id=body.get("agentId", "anon"),
                    challenge_id=body["challenge"]["id"],
                    difficulty=body["challenge"]["difficulty"],
                    solve_time_ms=result["elapsed"],
                    suspicious=False,
                )
            )
            return self._send(200, {**result, "proofToken": token})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_address[1]}", verifier, issuer


def _installed_from_site_packages() -> None:
    import imrobot

    path = Path(imrobot.__file__).resolve()
    assert "site-packages" in path.parts, (
        f"imrobot imported from {path}, not from the installed artifact"
    )
    assert Path(sys.prefix).resolve() in path.parents, (
        f"imrobot at {path} is outside the venv {sys.prefix}"
    )


def _round_trip() -> None:
    import asyncio

    from imrobot import ImRobotVerifier, ProofTokenIssuer, solve_challenge

    async def main() -> None:
        v = ImRobotVerifier(SECRET, difficulty="medium")
        signed = await v.generate()
        r = await v.verify(signed, solve_challenge(signed))
        assert r.get("valid") is True, r
        assert (await v.verify(await v.generate(), "wrong")).get("valid") is False
        issuer = ProofTokenIssuer(SECRET)
        token = await issuer.issue(
            agent_id="smoke",
            challenge_id=signed["id"],
            difficulty="medium",
            solve_time_ms=3,
            suspicious=False,
        )
        claims = await issuer.verify(token)
        assert claims.get("valid") is True and claims["payload"]["sub"] == "smoke", claims

    asyncio.run(main())


def probe_base(expected_version: str) -> None:
    import importlib
    import importlib.metadata as md
    import importlib.util

    import imrobot

    _installed_from_site_packages()
    assert imrobot.__version__ == expected_version == md.version("imrobot"), (
        imrobot.__version__,
        md.version("imrobot"),
        expected_version,
    )
    files = {str(f).replace("\\", "/") for f in (md.files("imrobot") or [])}
    assert "imrobot/py.typed" in files, "py.typed missing from the distribution"
    _round_trip()

    from imrobot.gate import pass_gate, solve_challenge_input

    url, verifier, issuer = _site()
    import asyncio

    challenge = asyncio.run(verifier.generate())
    assert (
        asyncio.run(verifier.verify(challenge, solve_challenge_input(challenge)))["valid"] is True
    )
    g = pass_gate(url, agent_id="wheel-smoke", allow_private_hosts=True)
    assert asyncio.run(issuer.verify(g.proof_token))["payload"]["sub"] == "wheel-smoke"

    # Optional modules need their extra; `import imrobot` (above) must not.
    # Without the extra, using the adapter raises ImportError, nothing else.
    factories = {
        "imrobot.fastapi": ("fastapi", lambda m: m.create_imrobot_router(secret=SECRET)),
        "imrobot.langchain": ("langchain_core", lambda m: m.get_langchain_tools()),
        "imrobot.crewai": ("crewai", lambda m: m.get_crewai_tools()),
    }
    for mod, (dep, use) in factories.items():
        if importlib.util.find_spec(dep) is not None:
            continue
        try:
            use(importlib.import_module(mod))
        except ImportError:
            continue
        raise AssertionError(f"{mod} worked without {dep} installed")


def probe_fastapi() -> None:
    import asyncio

    import httpx
    from fastapi import Depends, FastAPI

    from imrobot import solve_challenge
    from imrobot.fastapi import create_imrobot_router, require_agent

    _installed_from_site_packages()
    app = FastAPI()
    app.include_router(create_imrobot_router(secret=SECRET, difficulty="easy"), prefix="/imrobot")
    guard = require_agent(secret=SECRET)

    @app.get("/protected")
    async def protected(payload: dict = Depends(guard)):  # noqa: B008
        return {"ok": True, "sub": payload.get("sub")}

    async def main() -> None:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://smoke") as c:
            challenge = (await c.get("/imrobot/challenge")).json()
            r = await c.post(
                "/imrobot/verify",
                json={"challenge": challenge, "answer": solve_challenge(challenge)},
            )
            assert r.status_code == 200, r.text
            token = r.json()["proofToken"]
            assert (await c.get("/protected")).status_code == 401
            ok = await c.get("/protected", headers={"X-Agent-Proof": token})
            assert ok.status_code == 200 and ok.json()["ok"] is True, ok.text

    asyncio.run(main())


def probe_wba() -> None:
    import asyncio

    from imrobot.agent import generate_agent_key, key_directory_response, sign_request
    from imrobot.web_bot_auth import DirectoryResponse, SignedHttpRequest, WebBotAuthVerifier

    _installed_from_site_packages()
    agent = "https://agent.example"
    key = generate_agent_key()

    def fetch(_url: str) -> DirectoryResponse:
        body, headers = key_directory_response([key.private_jwk], authority="agent.example")
        return DirectoryResponse(200, {k.lower(): v for k, v in headers.items()}, body.encode())

    h = sign_request(
        "GET",
        "https://site.example/api/data?x=1",
        private_jwk=key.private_jwk,
        signature_agent=agent,
    )
    req = SignedHttpRequest(
        method="GET",
        url="/api/data?x=1",
        headers={"host": "site.example", **{k.lower(): v for k, v in h.items()}},
    )
    v = WebBotAuthVerifier(
        trusted_signature_agents=[agent], fetch=fetch, require_signed_directory=True
    )
    r = asyncio.run(v.verify(req))
    assert r.verified and r.keyid == key.keyid, r


def probe_langchain() -> None:
    import asyncio
    import json

    from imrobot.langchain import get_langchain_tools

    _installed_from_site_packages()
    url, verifier, issuer = _site()
    pass_tool, solve_tool = get_langchain_tools(agent_id="fw-smoke", allow_private_hosts=True)
    out = json.loads(pass_tool.invoke({"url": url}))
    assert asyncio.run(issuer.verify(out["proofToken"]))["payload"]["sub"] == "fw-smoke", out
    challenge = asyncio.run(verifier.generate())
    answer = json.loads(solve_tool.invoke({"challenge": challenge}))["answer"]
    assert asyncio.run(verifier.verify(challenge, answer))["valid"] is True


def probe_crewai() -> None:
    import asyncio
    import json

    from imrobot.crewai import get_crewai_tools

    _installed_from_site_packages()
    url, verifier, issuer = _site()
    pass_tool, solve_tool = get_crewai_tools(agent_id="fw-smoke", allow_private_hosts=True)
    out = json.loads(pass_tool.run(url=url))
    assert asyncio.run(issuer.verify(out["proofToken"]))["payload"]["sub"] == "fw-smoke", out
    challenge = asyncio.run(verifier.generate())
    answer = json.loads(solve_tool.run(challenge=challenge))["answer"]
    assert asyncio.run(verifier.verify(challenge, answer))["valid"] is True


def probe_sdist(expected_version: str) -> None:
    import imrobot

    _installed_from_site_packages()
    assert imrobot.__version__ == expected_version, (imrobot.__version__, expected_version)
    _round_trip()


# --------------------------------------------------------------------------- driver


def _pyproject_version(root: Path) -> str:
    import re

    text = (root / "pyproject.toml").read_text(encoding="utf-8")
    m = re.search(r'^\[project\][^\[]*?^version\s*=\s*"([^"]+)"', text, re.M | re.S)
    if not m:
        raise SystemExit("version not found in python/pyproject.toml")
    return m.group(1)


def _venv_python(env_dir: Path) -> Path:
    return env_dir / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def run_scenario(name: str, dist: Path, version: str) -> tuple[bool, str]:
    wheels = sorted(glob.glob(str(dist / "imrobot-*.whl")))
    sdists = sorted(glob.glob(str(dist / "imrobot-*.tar.gz")))
    if name == "sdist":
        if len(sdists) != 1:
            return False, f"expected one sdist in {dist}, found {sdists}"
        target = sdists[0]
    else:
        if len(wheels) != 1:
            return False, f"expected one wheel in {dist}, found {wheels}"
        target = wheels[0] if name == "base" else f"{wheels[0]}[{name}]"
    with tempfile.TemporaryDirectory(prefix=f"imrobot-{name}-") as tmp:
        env_dir = Path(tmp) / "venv"
        venv.create(env_dir, with_pip=True, clear=True)
        py = str(_venv_python(env_dir))
        pip = [py, "-m", "pip", "install", "--disable-pip-version-check", "--no-input", "-q"]
        try:
            r = subprocess.run(
                [*pip, target, *EXTRA_REQS.get(name, [])],
                cwd=tmp,
                capture_output=True,
                text=True,
                timeout=1200,
            )
            if r.returncode != 0:
                return False, f"pip install {target} failed:\n{r.stdout}\n{r.stderr}"
            r = subprocess.run(
                [py, "-I", str(Path(__file__).resolve()), "--probe", name, "--version", version],
                cwd=tmp,
                capture_output=True,
                text=True,
                timeout=600,
            )
        except subprocess.TimeoutExpired as e:
            return False, f"timed out after {e.timeout:.0f} s: {' '.join(map(str, e.cmd))}"
        return r.returncode == 0, (r.stdout + r.stderr).strip()


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", type=Path, default=Path(__file__).resolve().parents[1] / "dist")
    ap.add_argument("--scenarios", default=",".join(ALL))
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--probe")
    ap.add_argument("--version")
    a = ap.parse_args(argv)

    if a.probe:
        probes = {
            "base": lambda: probe_base(a.version),
            "fastapi": probe_fastapi,
            "wba": probe_wba,
            "langchain": probe_langchain,
            "crewai": probe_crewai,
            "sdist": lambda: probe_sdist(a.version),
        }
        probes[a.probe]()
        print(f"probe {a.probe}: ok")
        return 0

    version = _pyproject_version(Path(__file__).resolve().parents[1])
    names = [s.strip() for s in a.scenarios.split(",") if s.strip()]
    unknown = [n for n in names if n not in ALL + ["crewai"]]
    if unknown:
        print(f"unknown scenarios: {unknown}", file=sys.stderr)
        return 2
    failed = []
    # Scenarios are independent venvs: run them side by side (pip waits on the network).
    with ThreadPoolExecutor(max_workers=max(1, a.jobs)) as pool:
        results = list(pool.map(lambda n: (n, *run_scenario(n, a.dist.resolve(), version)), names))
    for name, ok, out in results:
        print(f"[{'PASS' if ok else 'FAIL'}] {name} (Python {sys.version.split()[0]})")
        if not ok:
            print(out)
            failed.append(name)
    if failed:
        print(f"WHEEL SMOKE FAIL: {', '.join(failed)}")
        return 1
    print(f"WHEEL SMOKE PASS: {', '.join(names)} (imrobot {version})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
