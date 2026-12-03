"""Aturan keputusan dan identitas checkpoint yang dipakai aplikasi."""

import os
from typing import Literal


MODEL_NAME = "indobenchmark/indobert-base-p1"
CHECKPOINT_PREFIX = "ckpt_ce"
MODEL_LABEL = "IndoBERT Cross-Entropy"
SEEDS = [42, 123, 999]
SEED_HOAX_THRESHOLD = 0.5
DECISION_RULE = os.environ.get("VERIDIX_DECISION_RULE", "unanimous")


def hoax_vote_mask(seed_scores):
    """Tandai skor per seed yang mencapai ambang kelas hoaks."""
    return seed_scores >= SEED_HOAX_THRESHOLD


def putuskan(
    votes_hoax: int, n: int, rule: str = DECISION_RULE,
) -> tuple[Literal["dinilai", "ambigu"], str]:
    if rule == "unanimous":
        if votes_hoax == n:
            return "dinilai", "BERPOLA HOAKS"
        if votes_hoax == 0:
            return "dinilai", "TIDAK BERPOLA HOAKS"
        return "ambigu", "PERLU VERIFIKASI (SEED TIDAK SEPAKAT)"
    if rule == "majority":
        return "dinilai", ("BERPOLA HOAKS" if votes_hoax * 2 > n else "TIDAK BERPOLA HOAKS")
    raise ValueError(f"aturan keputusan tidak dikenal: {rule}")
