"""Fetch three fixed utterances from the public LibriSpeech demo subset."""
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

URL = ("https://datasets-server.huggingface.co/first-rows?"
       "dataset=hf-internal-testing%2Flibrispeech_asr_demo&config=clean&split=validation")
DEST = Path(__file__).resolve().parent / "fixtures"
INDICES = (0, 9, 27)


def main():
    DEST.mkdir(exist_ok=True)
    with urlopen(URL, timeout=30) as response:
        rows = json.load(response)["rows"]
    items = []
    for index in INDICES:
        row = rows[index]["row"]
        source = row["audio"][0]["src"]
        with urlopen(source, timeout=30) as response:
            data = response.read()
        suffix = ".flac" if data.startswith(b"fLaC") else ".wav"
        path = DEST / (row["id"] + suffix)
        path.write_bytes(data)
        items.append({"id": row["id"], "file": path.name, "speaker": row["speaker_id"],
                      "text": row["text"], "sha256": hashlib.sha256(data).hexdigest()})
    (DEST / "librispeech.json").write_text(json.dumps(items, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
