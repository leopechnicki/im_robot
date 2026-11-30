"""Duel answer space (since 1.1.0) -- mirrors test/answer-space.test.ts.

Lex (1.0.0 review): answering "1" to every duel passed 12% of medium
challenges, because collapsing ops (length, vowel_count, char_code_sum,
count_chars) squeezed the value into a small number. Every generated pipeline
now ends in a hash and no generated step leaves fewer than 6 characters.
"""

from __future__ import annotations

import re
from collections import Counter

import pytest

from imrobot import execute_pipeline
from imrobot.server import HIGH_ENTROPY_TAILS, _generate_challenge

COLLAPSING = {"length", "vowel_count", "char_code_sum", "count_chars"}
DIFFICULTIES = ("easy", "medium", "hard")
TOTAL = 10_000
MAX_CONSTANT_GUESS_RATE = 0.02


@pytest.mark.parametrize("sha256", [False, True])
def test_constant_guess_stays_under_two_percent(sha256: bool) -> None:
    per = -(-TOTAL // len(DIFFICULTIES))
    overall: Counter[str] = Counter()
    for difficulty in DIFFICULTIES:
        counts: Counter[str] = Counter()
        for _ in range(per):
            c = _generate_challenge(difficulty, None, sha256=sha256)
            counts[execute_pipeline(c["seed"], c["pipeline"])] += 1
        assert counts["1"] / per <= MAX_CONSTANT_GUESS_RATE, difficulty
        assert counts.most_common(1)[0][1] / per <= MAX_CONSTANT_GUESS_RATE, difficulty
        assert not [a for a in counts if re.fullmatch(r"\d{1,2}", a)], difficulty
        overall.update(counts)
    n = sum(overall.values())
    assert n >= TOTAL
    assert overall.most_common(1)[0][1] / n <= MAX_CONSTANT_GUESS_RATE


def test_pipelines_end_in_a_hash_and_never_collapse() -> None:
    for sha256 in (False, True):
        for difficulty in DIFFICULTIES:
            for _ in range(300):
                c = _generate_challenge(difficulty, None, sha256=sha256)
                ops = [o["op"] for o in c["pipeline"]]
                assert ops[-1] in HIGH_ENTROPY_TAILS, ops
                assert not COLLAPSING.intersection(ops), ops
                v = c["seed"]
                for op in c["pipeline"][:-1]:
                    v = execute_pipeline(v, [op])
                    assert len(v) >= 6, (op, v)
