"""Fetch the pinned 500M safetensors asset even on interrupted connections."""
import argparse
import hashlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import sleep
from urllib.request import Request, urlopen

from huggingface_hub import model_info, snapshot_download

REPO = "HuggingFaceTB/SmolVLM-500M-Instruct"
REVISION = "753c1752602b5e739af7a7fa6947a635051897a3"
ASSET = "model.safetensors"
CHUNK = 8 * 1024 * 1024


def part(start, length, cache):
    end = min(start + CHUNK, length) - 1
    path = cache / str(start)
    if path.is_file() and path.stat().st_size == end - start + 1:
        return path
    url = f"https://huggingface.co/{REPO}/resolve/{REVISION}/{ASSET}?piece={start}"
    for attempt in range(5):
        try:
            request = Request(url, headers={"Range": f"bytes={start}-{end}"})
            with urlopen(request, timeout=45) as response:
                if response.headers.get("Content-Range") != f"bytes {start}-{end}/{length}":
                    raise OSError("Unexpected content range")
                data = response.read()
            if len(data) != end - start + 1:
                raise OSError("Incomplete model chunk")
            path.write_bytes(data)
            return path
        except OSError:
            if attempt == 4:
                raise
            sleep(attempt + 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    args.destination.mkdir(parents=True, exist_ok=True)
    target = args.destination / ASSET
    if not target.exists():
        manifest = model_info(REPO, revision=REVISION, files_metadata=True, token=False)
        spec = next(entry for entry in manifest.siblings if entry.rfilename == ASSET)
        cache = args.destination / ".parts"
        cache.mkdir(exist_ok=True)
        pending = target.with_suffix(".pending")
        digest = hashlib.sha256()
        with ThreadPoolExecutor(max_workers=16) as pool, pending.open("wb") as output:
            for i, path in enumerate(pool.map(lambda x: part(x, spec.size, cache), range(0, spec.size, CHUNK))):
                data = path.read_bytes()
                digest.update(data)
                output.write(data)
                if i % 12 == 0:
                    print(f"{output.tell()} / {spec.size} bytes", flush=True)
        if digest.hexdigest() != spec.lfs.sha256:
            raise OSError("500M weights checksum mismatch")
        pending.replace(target)
    snapshot_download(REPO, revision=REVISION, local_dir=args.destination, token=False,
                      allow_patterns=["*.json", "*.txt", "*.jinja"])


if __name__ == "__main__":
    main()
