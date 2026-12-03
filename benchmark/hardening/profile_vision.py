"""Profile pinned local VLMs on separate development and test cohorts."""
import argparse
import base64
import gc
import hashlib
import json
import math
import re
import sys
from pathlib import Path
from time import perf_counter

import psutil
import torch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from providers.local_models import Vision  # noqa: E402

CONTRACT = json.loads((ROOT / "realtime/vision-contract.json").read_text("utf-8"))
CANDIDATES = {
    "256m": ("smolvlm", "d039ab0d4b9311b617e8ffec1d06c8464364aeb3"),
    "500m": ("smolvlm500", "753c1752602b5e739af7a7fa6947a635051897a3"),
}
MIN_SCORE = 0.45


def percentile(values, quantile):
    ordered = sorted(values)
    return round(ordered[math.ceil(len(ordered) * quantile) - 1], 3) if ordered else None


def decide(response):
    answer = re.sub(r"^(an?|the) ", "", response.strip().lower()).rstrip(".!")
    return answer if answer in CONTRACT["labels"] else "unclear"


def quality(rows):
    count = len(rows)
    answers = [row for row in rows if row["selective"] not in ("other", "unclear")]
    return {"n": count, "correct": sum(row["correct"] for row in rows),
            "selectiveCorrect": sum(row["selectiveCorrect"] for row in answers),
            "answered": len(answers),
            "latencyMs": {f"p{n}": percentile([row["wallMs"] for row in rows], n / 100) for n in (50, 95, 99)},
            "tokens": {name: sum(row[name] for row in rows) for name in ("inputTokens", "outputTokens")}}


def run(candidate, split, dataset, files, model_base, device, profile):
    name, revision = CANDIDATES[candidate]
    use_cuda = device == "cuda"
    process = psutil.Process()
    gc.collect()
    if use_cuda:
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()
    before = process.memory_info().rss
    start = perf_counter()
    model = Vision(model_base / name, device, 4, image_splitting=split)
    if use_cuda:
        torch.cuda.synchronize()
    load = (perf_counter() - start) * 1000

    def one(row):
        content = (files / (row["id"] + ".jpg")).read_bytes()
        if hashlib.sha256(content).hexdigest() != row["sha256"]:
            raise ValueError(f"Fixture checksum mismatch: {row['id']}")
        payload = {"content": CONTRACT["prompt"], "images": [base64.b64encode(content).decode("ascii")]}
        start = perf_counter()
        response = model.classify(payload)
        if use_cuda:
            torch.cuda.synchronize()
        wall = (perf_counter() - start) * 1000
        raw = response["message"]["content"]
        label = decide(raw)
        score = response["sequence_score"]
        selective = label if score is None or score >= MIN_SCORE else "unclear"
        return {"id": row["id"], "raw": raw, "label": label, "score": score, "selective": selective,
                "correct": label in row["accepted"], "selectiveCorrect": selective in row["accepted"],
                "accepted": row["accepted"], "designated": row["designated"],
                "occluded": row["target"]["occluded"], "meanLuma": row["mean_luma"],
                "personAnnotated": row["person_annotated"], "wallMs": wall,
                "inputTokens": response["prompt_eval_count"], "outputTokens": response["eval_count"],
                "timingsMs": response["timing_ms"]}

    # Use a fixed development image as the cold first request and exclude it from aggregate timings.
    first = one(profile)
    samples = []
    work_start = perf_counter()
    for row in dataset:
        samples.append(one(row))
    elapsed = perf_counter() - work_start
    slices = {label: quality([row for row in samples if row["designated"] == label])
              for label in sorted({row["designated"] for row in samples})}
    attributes = {key: quality([row for row in samples if predicate(row)]) for key, predicate in {
        "occluded": lambda row: row["occluded"], "notOccluded": lambda row: not row["occluded"],
        "lowerLuma": lambda row: row["meanLuma"] < 100,
        "higherLuma": lambda row: row["meanLuma"] >= 100,
        "personAnnotated": lambda row: row["personAnnotated"],
    }.items()}
    result = {"model": candidate, "revision": revision, "imageSplitting": split, "mode": "fp16" if use_cuda else "fp32",
              "initMs": load, "firstMs": first["wallMs"], "processRssBeforeMiB": before / 2**20,
              "processRssAfterMiB": process.memory_info().rss / 2**20,
              "gpuAllocatedPeakMiB": torch.cuda.max_memory_allocated() / 2**20 if use_cuda else None,
              "gpuReservedPeakMiB": torch.cuda.max_memory_reserved() / 2**20 if use_cuda else None,
              "imagesPerSecond": len(samples) / elapsed, "aggregate": quality(samples),
              "byClass": slices, "byAttribute": attributes, "rows": samples}
    del model
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--phase", choices=["dev", "test"], required=True)
    parser.add_argument("--selection", type=Path, required=True)
    parser.add_argument("--device", choices=["cuda", "cpu"], default="cuda")
    parser.add_argument("--model", choices=list(CANDIDATES), help="Isolate a candidate for fault recovery")
    args = parser.parse_args()
    metadata = json.loads((ROOT / "benchmark/hardening/vision-manifest.json").read_text("utf-8"))
    subset = [row for row in metadata if row["partition"] == args.phase]
    warmup = next(row for row in metadata if row["partition"] == "dev")
    if not subset:
        raise RuntimeError("Missing selected cohort")
    if args.phase == "dev":
        variants = [(model, split) for model in CANDIDATES for split in (True, False)]
    else:
        selected = json.loads(args.selection.read_text("utf-8"))
        variants = [(item["model"], item["imageSplitting"]) for item in selected["perModel"]]
    if args.model:
        variants = [item for item in variants if item[0] == args.model]
    results = []
    for model, split in variants:
        print(f"{args.phase} {model} splitting={split} on {len(subset)} images", flush=True)
        result = run(model, split, subset, args.cache, args.models, args.device, warmup)
        print(result["aggregate"], flush=True)
        results.append(result)
        args.out.write_text(json.dumps({"phase": args.phase, "device": torch.cuda.get_device_name() if args.device == "cuda" else "CPU",
                                        "torch": torch.__version__, "minSequenceScore": MIN_SCORE, "results": results}, indent=2) + "\n",
                            encoding="utf-8", newline="\n")
    if args.phase == "dev":
        def choose(items):
            best = max(row["aggregate"]["correct"] for row in items)
            eligible = [row for row in items if row["aggregate"]["correct"] >= best - 1]
            win = min(eligible, key=lambda row: row["aggregate"]["latencyMs"]["p50"])
            return {key: win[key] for key in ("model", "imageSplitting", "revision")}

        result = {"rule": "within one development hit of best, then lowest p50",
                  "perModel": [choose([r for r in results if r["model"] == m]) for m in CANDIDATES if any(r["model"] == m for r in results)],
                  "recommended": choose(results)}
        args.selection.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
