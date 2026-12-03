"""Benchmark an INT8 dual-encoder alternative with the same frozen visual cohort."""
import argparse
import hashlib
import json
from pathlib import Path
from time import perf_counter

import numpy as np
import onnxruntime as ort
import psutil
from PIL import Image
from transformers import AutoImageProcessor, AutoTokenizer

from profile_vision import CONTRACT, ROOT, percentile

REPO = "Xenova/mobileclip_s0"
REVISION = "757d59c9c6870a76a4b0306f05f5061bca15c39f"
PHRASES = {"knife": "a kitchen knife", "pan": "a frying pan", "stove": "a gas stove",
           "other": "a room or an unrelated object", "unclear": "an unclear blurry photograph"}


def matrix(session, args, output):
    names = {tensor.name for tensor in session.get_inputs()}
    candidates = [tensor.name for tensor in session.get_outputs() if output in tensor.name]
    if len(candidates) != 1:
        raise RuntimeError(f"Expected a single {output} output")
    value = session.run(candidates, {key: value for key, value in args.items() if key in names})[0]
    return value / np.maximum(np.linalg.norm(value, axis=1, keepdims=True), 1e-9)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    if args.fetch:
        from huggingface_hub import snapshot_download
        from fetch_500m import download_asset
        snapshot_download(REPO, revision=REVISION, token=False, local_dir=args.model,
                          allow_patterns=["*.json", "LICENSE"])
        for asset in ("onnx/text_model_quantized.onnx", "onnx/vision_model_quantized.onnx"):
            download_asset(REPO, REVISION, asset, args.model)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    before = psutil.Process().memory_info().rss
    start = perf_counter()
    text_model = ort.InferenceSession(str(args.model / "onnx/text_model_quantized.onnx"), options, providers=["CPUExecutionProvider"])
    visual = ort.InferenceSession(str(args.model / "onnx/vision_model_quantized.onnx"), options, providers=["CPUExecutionProvider"])
    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True)
    processor = AutoImageProcessor.from_pretrained(args.model, local_files_only=True)
    labels = CONTRACT["labels"]
    phrases = ["a photograph of " + PHRASES.get(label, label) for label in labels]
    text_args = tokenizer(phrases, padding="max_length", truncation=True, max_length=77, return_tensors="np")
    text_features = matrix(text_model, text_args, "text_embeds")
    init = (perf_counter() - start) * 1000
    dataset = json.loads((ROOT / "benchmark/hardening/vision-manifest.json").read_text("utf-8"))

    def one(row):
        path = args.cache / (row["id"] + ".jpg")
        if hashlib.sha256(path.read_bytes()).hexdigest() != row["sha256"]:
            raise ValueError("Image hash mismatch")
        start = perf_counter()
        with Image.open(path) as photo:
            batch = processor(images=photo.convert("RGB"), return_tensors="np")
        vector = matrix(visual, batch, "image_embeds")
        scores = (vector @ text_features.T)[0]
        winner = int(np.argmax(scores))
        label = labels[winner]
        return {"id": row["id"], "label": label, "cosine": float(scores[winner]),
                "correct": label in row["accepted"], "accepted": row["accepted"],
                "designated": row["designated"], "partition": row["partition"],
                "wallMs": (perf_counter() - start) * 1000}

    first = one(dataset[0])
    partitions = {}
    for name in ("dev", "test"):
        start = perf_counter()
        rows = [one(row) for row in dataset if row["partition"] == name]
        elapsed = perf_counter() - start
        partitions[name] = {"n": len(rows), "correct": sum(row["correct"] for row in rows),
                            "imagesPerSecond": len(rows) / elapsed,
                            "latencyMs": {f"p{n}": percentile([row["wallMs"] for row in rows], n / 100)
                                          for n in (50, 95, 99)}, "rows": rows}
        print(name, {key: value for key, value in partitions[name].items() if key != "rows"}, flush=True)
    evidence = {"model": REPO, "revision": REVISION, "execution": "ONNX Runtime CPU, quantized", "ortVersion": ort.__version__,
                "gpuAllocatedMiB": 0, "initMs": init, "firstMs": first["wallMs"],
                "processRssBeforeMiB": before / 2**20, "processRssAfterMiB": psutil.Process().memory_info().rss / 2**20,
                "prompts": phrases, **partitions}
    args.out.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
