"""Cross-language vectors for the JS image challenge "vision + pipeline" mode.

The JS SDK's ``ImageChallengePool({ pipeline: true })`` issues challenges whose
answer is ``execute_pipeline(seed + ":" + normalise(visual_answer), pipeline)``.
The README tells Python agents to solve them with ``imrobot.execute_pipeline``;
these vectors (produced by the JS reference, ``test/fixtures/``) keep that true,
including the ``xor_encode`` / ``byte_xor`` -> ``sha256`` chains whose chars go
above 0x7F before hashing.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from imrobot import execute_pipeline

FIXTURE = Path(__file__).resolve().parents[2] / "test" / "fixtures" / "image-pipeline-vectors.json"

_NUMBER_WORDS = {
    w: str(i)
    for i, w in enumerate(
        [
            "zero",
            "one",
            "two",
            "three",
            "four",
            "five",
            "six",
            "seven",
            "eight",
            "nine",
            "ten",
            "eleven",
            "twelve",
            "thirteen",
            "fourteen",
            "fifteen",
            "sixteen",
            "seventeen",
            "eighteen",
            "nineteen",
            "twenty",
        ]
    )
}


def normalise(answer: str) -> str:
    """The documented rule: trim, lower-case, single spaces, a whole-answer number word -> digits."""
    basic = re.sub(r"\s+", " ", answer.strip().lower())
    return _NUMBER_WORDS.get(basic, basic)


def _vectors() -> list[dict]:
    if not FIXTURE.exists():  # sdist without the JS tree
        pytest.skip("JS fixture not present")
    return json.loads(FIXTURE.read_text(encoding="utf-8"))["vectors"]


def test_fixture_covers_every_allowlisted_op() -> None:
    ops = {op["op"] for v in _vectors() for op in v["pipeline"]}
    assert {
        "reverse",
        "caesar",
        "rot13",
        "atbash",
        "base64_encode",
        "hex_encode",
        "xor_encode",
        "byte_xor",
        "sha256",
        "substring",
    } <= ops


def test_normalisation_matches_js() -> None:
    for v in _vectors():
        assert v["seed"] + ":" + normalise(v["visualAnswer"]) == v["normalisedInput"]


def test_pipeline_output_matches_js() -> None:
    for v in _vectors():
        assert execute_pipeline(v["normalisedInput"], v["pipeline"][:-1]) == v["beforeTruncation"]
        assert execute_pipeline(v["normalisedInput"], v["pipeline"]) == v["answer"]
        assert re.fullmatch(r"[0-9a-f]{8}", v["answer"])


def test_multi_image_vectors_match_js() -> None:
    """1.1.0 multi-image challenges: normalise each answer, join with "|", then the pipeline."""
    if not FIXTURE.exists():
        pytest.skip("JS fixture not present")
    multi = json.loads(FIXTURE.read_text(encoding="utf-8"))["multiVectors"]
    assert len(multi) >= 3
    for v in multi:
        joined = "|".join(normalise(a) for a in v["visualAnswers"])
        assert v["seed"] + ":" + joined == v["normalisedInput"]
        assert execute_pipeline(v["normalisedInput"], v["pipeline"]) == v["answer"]
