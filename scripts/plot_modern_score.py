"""Plot modern score curve: years-off (X) vs score (Y), spline + asymptote."""

from __future__ import annotations

from pathlib import Path

import matplotlib.pyplot as plt

# Mirror MODERN_SCORE_DEFAULTS / modernScoreTune in src/config.js
LINEAR_END = 10
LINEAR_SCORE = 90
MID_END = 100
MID_SCORE = 70
LOG_END = 1000
LOG_SCORE = 10


def score_anchors() -> list[tuple[float, float]]:
    return [
        (0.0, 100.0),
        (LINEAR_END, LINEAR_SCORE),
        (MID_END, MID_SCORE),
        (LOG_END, LOG_SCORE),
    ]


def pchip_slopes(xs: list[float], ys: list[float]) -> list[float]:
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    delta = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    d = [0.0] * n
    d[0] = delta[0]
    d[-1] = delta[-1]
    for i in range(1, n - 1):
        if delta[i - 1] * delta[i] <= 0:
            d[i] = 0.0
        else:
            w1 = 2 * h[i] + h[i - 1]
            w2 = h[i] + 2 * h[i - 1]
            d[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i])
    return d


def eval_hermite(
    x: float, x0: float, x1: float, y0: float, y1: float, d0: float, d1: float
) -> float:
    h = x1 - x0
    t = (x - x0) / h
    t2 = t * t
    t3 = t2 * t
    h00 = 2 * t3 - 3 * t2 + 1
    h10 = t3 - 2 * t2 + t
    h01 = -2 * t3 + 3 * t2
    h11 = t3 - t2
    return h00 * y0 + h10 * h * d0 + h01 * y1 + h11 * h * d1


def score_absolute_error_raw(error: float) -> float:
    if error <= 0:
        return 100.0
    anchors = score_anchors()
    xs = [a[0] for a in anchors]
    ys = [a[1] for a in anchors]
    slopes = pchip_slopes(xs, ys)
    last = len(xs) - 1

    if error >= xs[last]:
        x_e, y_e, d_e = xs[last], ys[last], slopes[last]
        if y_e <= 0:
            return 0.0
        k_raw = (d_e / y_e) if d_e < 0 else (-1.0 / x_e)
        k = max(k_raw, -1.0 / x_e)
        return y_e * pow(2.718281828459045, k * (error - x_e))

    i = 0
    while i < last - 1 and error > xs[i + 1]:
        i += 1
    return eval_hermite(
        error, xs[i], xs[i + 1], ys[i], ys[i + 1], slopes[i], slopes[i + 1]
    )


def main() -> None:
    x_max = 1500
    xs = [i * (x_max / 500) for i in range(501)]
    ys = [score_absolute_error_raw(x) for x in xs]

    fig, ax = plt.subplots(figsize=(8, 4.5), dpi=140)
    ax.plot(xs, ys, color="#0f6b5c", linewidth=2.2, label="modern score (PCHIP)")
    ax.axvline(LOG_END, color="#5c564c", linestyle="--", linewidth=1, alpha=0.7)
    anchors = score_anchors()
    ax.scatter(
        [a[0] for a in anchors],
        [a[1] for a in anchors],
        color="#0f6b5c",
        zorder=3,
    )
    for x, y in anchors:
        ax.annotate(
            f"{x:g}y → {y:g}",
            (x, y),
            textcoords="offset points",
            xytext=(6, 6),
            fontsize=8,
        )

    ax.set_xlim(0, x_max)
    ax.set_ylim(0, 105)
    ax.set_xlabel("Years off")
    ax.set_ylabel("Score")
    ax.set_title("HistoTap modern scoring curve (spline + asymptote)")
    ax.grid(True, alpha=0.35)
    fig.tight_layout()

    out_dir = Path(__file__).resolve().parents[1] / "media"
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / "modern-score-curve.png"
    fig.savefig(out)
    print(f"Wrote {out}")


if __name__ == "__main__":
    main()
