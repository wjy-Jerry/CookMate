"""Freeze public English speech fixtures and provenance without exposing signed download URLs."""
import argparse
import hashlib
import json
import tarfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

MINDS = "https://datasets-server.huggingface.co/first-rows?dataset=PolyAI%2Fminds14&config={}&split=train"
COMMANDS = "https://storage.googleapis.com/download.tensorflow.org/data/speech_commands_test_set_v0.02.tar.gz"
LOCALES = ("en-AU", "en-GB", "en-US")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def stable_rank(identifier):
    return digest(("cookmate21-v1:" + identifier).encode())


def download(url):
    with urlopen(url, timeout=90) as connection:
        return connection.read()


def minds(locale):
    source = json.loads(download(MINDS.format(locale)))["rows"]
    candidates = [item for item in source
                  if 6 <= len(item["row"]["transcription"].split()) <= 19]
    ranked = sorted(candidates, key=lambda item: stable_rank(item["row"]["path"]))[:8]
    if len(ranked) != 8:
        raise RuntimeError(f"Insufficient examples for {locale}")
    clips = []
    for item in ranked:
        row = item["row"]
        data = download(row["audio"][0]["src"])
        if not data.startswith(b"RIFF"):
            raise ValueError(f"Unexpected audio container for {locale}")
        clips.append(({"id": f"minds-{locale}-{item['row_idx']}", "source": "MINDS-14",
                       "locale": locale, "speaker": None, "origin": row["path"],
                       "index": item["row_idx"], "text": row["transcription"]}, data))
    return clips


def keywords(archive):
    clips = []
    speakers = set()
    with tarfile.open(archive, "r:gz") as source:
        index = {}
        for member in source.getmembers():
            label = Path(member.name).parent.name
            if member.isfile() and label in ("yes", "no", "stop", "_silence_") and member.name.endswith(".wav"):
                index.setdefault(label, []).append(member)
        for label in ("yes", "no", "stop", "_silence_"):
            selected = 0
            for member in sorted(index.get(label, []), key=lambda m: stable_rank(m.name)):
                speaker = Path(member.name).stem.split("_nohash_")[0]
                noise = label == "_silence_"
                if not noise and speaker in speakers:
                    continue
                if not noise:
                    speakers.add(speaker)
                data = source.extractfile(member).read()
                identifier = f"sc-{label.strip('_')}-{selected}"
                clips.append(({"id": identifier, "source": "Speech Commands v0.02 official test",
                               "locale": None, "speaker": None if noise else speaker,
                               "origin": member.name, "text": "" if noise else label,
                               "kind": "noise" if noise else "command"}, data))
                selected += 1
                if selected == 6:
                    break
            if selected != 6:
                raise RuntimeError(f"Insufficient held-out files for {label}")
    return clips


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--only", choices=("all", "minds", "commands"), default="all")
    parser.add_argument("--dest", type=Path, default=Path("benchmark/hardening/audio"))
    args = parser.parse_args()
    if args.only != "minds" and not args.archive.exists():
        args.archive.parent.mkdir(parents=True, exist_ok=True)
        # Write via a temporary file so a failed response can be retried cleanly.
        pending = args.archive.with_suffix(".download")
        with urlopen(COMMANDS, timeout=180) as response, pending.open("wb") as target:
            while block := response.read(1024 * 1024):
                target.write(block)
        pending.replace(args.archive)
    result = []
    if args.only != "commands":
        with ThreadPoolExecutor(max_workers=3) as executor:
            groups = list(executor.map(minds, LOCALES))
        result.extend(clip for group in groups for clip in group)
    if args.only != "minds":
        result.extend(keywords(args.archive))
    args.dest.mkdir(parents=True, exist_ok=True)
    metadata = args.dest / "manifest.json"
    existing = json.loads(metadata.read_text("utf-8")) if args.only != "all" and metadata.exists() else []
    manifest = [item for item in existing if (item["source"] == "MINDS-14") == (args.only == "commands")]
    for item, data in result:
        filename = item["id"] + ".wav"
        (args.dest / filename).write_bytes(data)
        manifest.append({**item, "file": filename, "sha256": digest(data)})
    metadata.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                        encoding="utf-8", newline="\n")
    print(f"Frozen {len(manifest)} recordings")


if __name__ == "__main__":
    main()
