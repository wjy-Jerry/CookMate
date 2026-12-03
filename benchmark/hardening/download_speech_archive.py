"""Fetch the official keyword test archive in verified byte ranges."""
import argparse
import hashlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import sleep
from urllib.request import Request, urlopen

from prepare_speech import COMMANDS

LENGTH = 112563277
CHUNK = 4 * 1024 * 1024


def fetch_range(start, cache):
    end = min(start + CHUNK, LENGTH) - 1
    path = cache / f"{start}.part"
    if path.is_file() and path.stat().st_size == end - start + 1:
        return path
    for attempt in range(5):
        try:
            request = Request(COMMANDS + f"?piece={start}", headers={"Range": f"bytes={start}-{end}"})
            with urlopen(request, timeout=40) as response:
                if response.headers.get("Content-Range") != f"bytes {start}-{end}/{LENGTH}":
                    raise OSError("Unexpected content range")
                value = response.read()
            if len(value) != end - start + 1:
                raise OSError("Unexpected content length")
            path.write_bytes(value)
            return path
        except OSError:
            if attempt == 4:
                raise
            sleep(attempt + 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    cache = args.destination.with_suffix(".parts")
    cache.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=8) as pool, args.destination.open("wb") as output:
        for path in pool.map(lambda start: fetch_range(start, cache), range(0, LENGTH, CHUNK)):
            output.write(path.read_bytes())
    with args.destination.open("rb") as file:
        print(hashlib.file_digest(file, "sha256").hexdigest())


if __name__ == "__main__":
    main()
