"""Replay fixed paired contrast changes on sixteen held-out annotated photos."""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path

from PIL import Image, ImageEnhance

from profile_vision import CONTRACT, ROOT, Vision, decide

FACTORS = (0.55, 1, 1.35)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    source = json.loads((ROOT / "benchmark/hardening/vision-manifest.json").read_text("utf-8"))
    test = [item for item in source if item["partition"] == "test"]
    labels = sorted({item["designated"] for item in test})
    cases = [item for label in labels for item in [row for row in test if row["designated"] == label][:2]]
    model = Vision(args.model, "cuda", 4)
    rows = []
    for item in cases:
        jpeg = (args.cache / (item["id"] + ".jpg")).read_bytes()
        if hashlib.sha256(jpeg).hexdigest() != item["sha256"]:
            raise ValueError("Input hash mismatch")
        for factor in FACTORS:
            if factor == 1:
                data = jpeg
            else:
                with Image.open(io.BytesIO(jpeg)) as input_image:
                    output = io.BytesIO()
                    ImageEnhance.Brightness(input_image).enhance(factor).save(output, "JPEG", quality=90)
                data = output.getvalue()
            response = model.classify({"content": CONTRACT["prompt"], "images": [base64.b64encode(data).decode("ascii")]})
            label = decide(response["message"]["content"])
            rows.append({"id": item["id"], "factor": factor, "accepted": item["accepted"], "label": label,
                         "imageSha256": hashlib.sha256(data).hexdigest(), "correct": label in item["accepted"]})
    summary = [{"factor": factor, "n": len(cases),
                "correct": sum(row["correct"] for row in rows if row["factor"] == factor)}
               for factor in FACTORS]
    args.out.write_text(json.dumps({"condition": "paired brightness stress", "model": "SmolVLM 256M FP16 tiled",
                                    "summary": summary, "rows": rows}, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(summary)


if __name__ == "__main__":
    main()
