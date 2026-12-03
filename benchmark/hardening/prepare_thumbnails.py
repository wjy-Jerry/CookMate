"""Extract RGB replay features from the same frozen, original-photo JPEG inputs."""
import argparse
import base64
import json
from pathlib import Path
from PIL import Image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    paths = sorted(args.cache.glob("*.jpg"))
    buckets = {}
    for path in paths:
        with Image.open(path) as image:
            buckets[path.stem] = base64.b64encode(image.convert("RGB").resize((24, 16)).tobytes()).decode("ascii")
    args.output.write_text(json.dumps(buckets) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
