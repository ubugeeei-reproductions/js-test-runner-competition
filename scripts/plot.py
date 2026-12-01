"""Render the unprofiled default-isolation comparison from recorded samples."""

import argparse
import json
from pathlib import Path
from statistics import median

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Patch

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--input", default="results/ci/runs.json")
parser.add_argument("--output", default="results/ci/comparison.svg")
parser.add_argument("--png", help="Optional PNG preview for visual review")
args = parser.parse_args()
result = json.loads(Path(args.input).read_text())
environment = result["environment"]
expected = environment["fixture"]["testCasesPerSuite"]

labels = {
    "vitest": "Vitest", "vp": "Vite+", "rstest": "Rstest", "uf": "uf",
    "jest": "Jest", "bun": "Bun", "node": "Node", "deno": "Deno",
}
runners = [r for r in labels if any(c["runner"] == r for c in result["cases"])]
colors = {"nomock": "#496AB7", "mock": "#C68B37"}


def completed(run):
    return (not run.get("timedOut") and run["exitCode"] is not None
            and run.get("passed") is not None
            and run["passed"] + run.get("failed", 0) == run.get("expectedTests", expected))


def passing(run):
    return completed(run) and run["exitCode"] == 0 and run["passed"] == run.get("expectedTests", expected)


def samples(runner, env, suite):
    case = next((c for c in result["cases"] if c["runner"] == runner and c["env"] == env
                 and c["suite"] == suite and c["isolate"] and not c.get("experiment")), None)
    return None if case is None else [r for r in result["runs"] if r["case"] == case["id"]]


plt.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 10, "svg.fonttype": "none",
    "svg.hashsalt": "js-test-runner-competition", "axes.spines.top": False,
    "axes.spines.right": False, "axes.spines.left": False,
})
fig, axes = plt.subplots(1, 2, figsize=(13.6, 6.7), sharex=True, sharey=True)
largest = 1.0
flagged = False
for ax, env, title in zip(axes, ["browser", "happy-dom"], ["Chromium", "happy-dom"]):
    for row, runner in enumerate(runners):
        if all(samples(runner, env, suite) is None for suite in colors):
            ax.text(1, row, "no browser mode", color="#888888", va="center", fontsize=9)
            continue
        for suite, offset in [("nomock", -0.17), ("mock", 0.17)]:
            runs = samples(runner, env, suite)
            y = row + offset
            if runs is None:
                ax.text(1, y, "not supported", color="#888888", va="center", fontsize=8)
                continue
            times = [r["wallSec"] for r in runs if completed(r)]
            if not times:
                ax.text(1, y, "incomplete", color="#A23939", va="center", fontsize=8)
                flagged = True
                continue
            value, lo, hi = median(times), min(times), max(times)
            failed = any(not passing(r) for r in runs)
            flagged |= failed
            largest = max(largest, hi)
            ax.barh(y, value, height=0.29, color=colors[suite], edgecolor="#444444" if failed else "none",
                    hatch="///" if failed else None, linewidth=0.5,
                    xerr=[[value - lo], [hi - value]], error_kw={"ecolor": "#333333", "capsize": 2, "elinewidth": 0.8})
            ax.annotate(f"{value:.1f}" + (" !" if failed else ""), (hi, y), xytext=(5, 0),
                        textcoords="offset points", va="center", fontsize=8)
    ax.set_title(title, loc="left", fontweight="bold", pad=12)
    ax.set_xlabel("Whole-run wall time (seconds)", labelpad=10)
    ax.set_axisbelow(True)
    ax.grid(axis="x", color="#E5E7EB", linewidth=0.7)
    ax.tick_params(axis="y", length=0, pad=12)
    ax.set_xlim(0, largest * 1.19)
axes[0].set_yticks(range(len(runners)), [labels[r] for r in runners])
axes[0].invert_yaxis()
rounds = environment.get("rounds", max(r["round"] for r in result["runs"]))
fig.suptitle(f"JavaScript test runners · {expected:,} tests per suite", x=0.08, y=0.965,
             ha="left", fontsize=18, fontweight="bold")
status = "" if result["complete"] else "PARTIAL RESULTS · "
fig.text(0.08, 0.905, f"{status}Default isolation · {environment['workers']} workers · medians of {rounds} rounds\n"
         "Error bars show the observed minimum–maximum across rounds.",
         ha="left", va="top", fontsize=10, color="#555555", linespacing=1.5)
legend = [Patch(facecolor=colors["nomock"], label="No module mocks"),
          Patch(facecolor=colors["mock"], label="Module mocks")]
if flagged:
    legend.append(Patch(facecolor="white", edgecolor="#444444", hatch="///", label="Failed/incomplete sample"))
fig.legend(handles=legend, loc="lower left", bbox_to_anchor=(0.075, 0.055), ncol=len(legend), frameon=False)
versions = environment["versions"]
version_text = " · ".join(f"{labels[r]} {environment['node'] if r == 'node' else versions.get({'vp': 'vite-plus', 'rstest': '@rstest/core'}.get(r, r), '?')}" for r in runners)
fig.text(0.08, 0.025, environment["date"][:10] + " · " + version_text, ha="left", fontsize=8, color="#666666")
fig.subplots_adjust(left=0.08, right=0.97, top=0.765, bottom=0.20, wspace=0.14)
output = Path(args.output)
output.parent.mkdir(parents=True, exist_ok=True)
fig.savefig(output, metadata={"Date": None, "Creator": "js-test-runner-competition"})
if args.png:
    fig.savefig(args.png, dpi=160)
plt.close(fig)
