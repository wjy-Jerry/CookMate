"""Freeze an Open Images cohort from annotations and download the selected original photos."""
import argparse
import csv
import hashlib
import io
import json
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import sleep
from urllib.request import urlopen

from PIL import Image, ImageOps, ImageStat

CLASSES = {
    "/m/05z55": "pasta", "/m/07j87": "tomato", "/m/09k_b": "lemon", "/m/058qzx": "knife",
    "/m/04v6l4": "pan", "/m/04kkgm": "bowl", "/m/02wv84t": "stove", "/m/029bxz": "oven",
}
ALIASES = {"/m/03hj559": "bowl"}
PERSON = "/m/01g317"
BUCKET = "https://open-images-dataset.s3.amazonaws.com/{}/{}.jpg"


def checksum(blob):
    return hashlib.sha256(blob).hexdigest()


def rank(image_id):
    return checksum(("cookmate21-v1:" + image_id).encode())


def annotations(path):
    targets, people = defaultdict(list), set()
    with path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            category, identity = row["LabelName"], row["ImageID"]
            if category == PERSON:
                people.add(identity)
            name = (CLASSES | ALIASES).get(category)
            if not name or row["IsDepiction"] != "0" or row["IsGroupOf"] != "0":
                continue
            box = [float(row[k]) for k in ("XMin", "YMin", "XMax", "YMax")]
            area = (box[2] - box[0]) * (box[3] - box[1])
            if area >= .02:
                targets[identity].append({"name": name, "box": box, "area": area, "mid": category,
                                          "occluded": row["IsOccluded"] == "1", "source": row["Source"]})
    return targets, people


def cohort(source, metadata, each):
    boxes, people = annotations(metadata)
    used, selected = set(), []
    for mid, label in CLASSES.items():
        remaining = each
        for occluded in (True, False):
            candidates = []
            for identity, items in boxes.items():
                eligible = [item for item in items if item["mid"] == mid and item["occluded"] == occluded]
                if eligible:
                    box = max(eligible, key=lambda item: item["area"])
                    candidates.append((identity, box))
            want_context = label in ("pan", "stove", "oven")
            candidates.sort(key=lambda pair: (0 if want_context and pair[0] in people else 1, rank(pair[0])))
            available = [(identity, box) for identity, box in candidates if identity not in used]
            take = min(each // 2, len(available)) if occluded else remaining
            if len(available) < take:
                raise ValueError(f"Insufficient {source} {label} candidates")
            for identity, box in available[:take]:
                used.add(identity)
                selected.append({"id": identity, "partition": "dev" if source == "validation" else "test",
                                 "upstream": source, "designated": label, "target": box,
                                 "person_annotated": identity in people,
                                 "accepted": sorted({item["name"] for item in boxes[identity]}),
                                 "url": BUCKET.format(source, identity)})
            remaining -= take
    return sorted(selected, key=lambda row: rank(row["id"]))


def obtain(row, cache):
    path = cache / (row["id"] + ".jpg")
    hash_file = path.with_suffix(".original-sha256")
    if not path.exists():
        for attempt in range(5):
            try:
                with urlopen(row["url"], timeout=15) as response:
                    data = response.read()
                break
            except OSError:
                if attempt == 4:
                    raise
                sleep(attempt + 1)
        with Image.open(io.BytesIO(data)) as photo:
            image = ImageOps.exif_transpose(photo).convert("RGB")
            image.thumbnail((512, 512))
            image.save(path, quality=90)
        original = checksum(data)
        hash_file.write_text(original, encoding="ascii")
    else:
        original = row.get("original_sha256") or (hash_file.read_text("ascii") if hash_file.exists() else None)
    frozen = path.read_bytes()
    with Image.open(io.BytesIO(frozen)) as photo:
        luma = ImageStat.Stat(photo.convert("L")).mean[0]
    return {**row, "original_sha256": original, "sha256": checksum(frozen),
            "mean_luma": round(luma, 3)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--metadata", type=Path)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, default=Path("benchmark/hardening/vision-manifest.json"))
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    if args.manifest.exists():
        rows = json.loads(args.manifest.read_text(encoding="utf-8"))
    elif args.metadata:
        rows = cohort("validation", args.metadata / "validation-boxes.csv", 4)
        rows += cohort("test", args.metadata / "test-boxes.csv", 14)
    else:
        parser.error("--metadata is required to create the first manifest")
    assert len({row["id"] for row in rows}) == len(rows)
    with ThreadPoolExecutor(max_workers=8) as pool:
        selected = list(pool.map(lambda row: obtain(row, args.cache), rows))
    if any(old.get("sha256") and old["sha256"] != new["sha256"] for old, new in zip(rows, selected)):
        raise RuntimeError("Frozen input checksum mismatch. Check Pillow and the upstream media.")
    args.manifest.write_text(json.dumps(selected, indent=2) + "\n", encoding="utf-8", newline="\n")
    print({name: sum(row["partition"] == name for row in selected) for name in ("dev", "test")})


if __name__ == "__main__":
    main()
