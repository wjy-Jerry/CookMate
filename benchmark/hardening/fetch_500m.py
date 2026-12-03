"""Fetch pinned model assets in verified, resumable HTTP byte ranges."""
import argparse
import hashlib
from concurrent.futures import ThreadPoolExecutor
from http.client import IncompleteRead
from pathlib import Path
from time import sleep
from urllib.request import Request, urlopen

from huggingface_hub import model_info, snapshot_download

REPO = "HuggingFaceTB/SmolVLM-500M-Instruct"
REVISION = "753c1752602b5e739af7a7fa6947a635051897a3"
ASSET = "model.safetensors"
CHUNK = 4 * 1024 * 1024


def download_asset(repo, revision, asset, directory, workers=16):
    target = directory / asset
    metadata = model_info(repo, revision=revision, files_metadata=True, token=False)
    spec = next(entry for entry in metadata.siblings if entry.rfilename == asset)
    if target.exists():
        with target.open("rb") as file:
            if hashlib.file_digest(file, "sha256").hexdigest() != spec.lfs.sha256:
                raise OSError(f"Existing model checksum mismatch: {target}")
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    cache = directory / (".parts-" + Path(asset).stem)
    cache.mkdir(exist_ok=True)

    def part(start):
        end = min(start + CHUNK, spec.size) - 1
        path = cache / str(start)
        length = end - start + 1
        if path.is_file() and path.stat().st_size == length:
            return path
        for attempt in range(6):
            try:
                url = f"https://huggingface.co/{repo}/resolve/{revision}/{asset}?piece={start}&end={end}&try={attempt}"
                request = Request(url, headers={"Range": f"bytes={start}-{end}"})
                with urlopen(request, timeout=24) as response:
                    if response.headers.get("Content-Range") != f"bytes {start}-{end}/{spec.size}":
                        raise OSError("Unexpected content range")
                    data = response.read()
                if len(data) != length:
                    raise OSError("Incomplete model chunk")
                path.write_bytes(data)
                return path
            except (OSError, IncompleteRead):
                if attempt == 5:
                    raise
                sleep(attempt + 1)

    pending = target.with_suffix(".pending")
    digest = hashlib.sha256()
    with ThreadPoolExecutor(max_workers=workers) as pool, pending.open("wb") as output:
        for i, path in enumerate(pool.map(part, range(0, spec.size, CHUNK))):
            data = path.read_bytes()
            digest.update(data)
            output.write(data)
            if i % 24 == 0:
                print(f"{output.tell()} / {spec.size} bytes", flush=True)
    if digest.hexdigest() != spec.lfs.sha256:
        raise OSError("Model weights checksum mismatch")
    pending.replace(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    download_asset(REPO, REVISION, ASSET, args.destination)
    snapshot_download(REPO, revision=REVISION, local_dir=args.destination, token=False,
                      allow_patterns=["*.json", "*.txt", "*.jinja"])


if __name__ == "__main__":
    main()
