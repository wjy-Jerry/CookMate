"""Record Piper-generated English command fixtures as mono PCM WAV files."""
import hashlib
import json
import sys
import wave
from pathlib import Path
from urllib.request import Request, urlopen

COMMANDS = {
    "next": "next step",
    "previous": "previous step",
    "setTimer": "set a timer for ten seconds",
    "confirm": "confirm",
    "pause": "pause the timer",
}


def main():
    url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8091/tts"
    destination = Path(__file__).resolve().parent / "fixtures"
    manifest = []
    for identifier, text in COMMANDS.items():
        request = Request(url, data=json.dumps({"text": text}).encode(),
                          headers={"Content-Type": "application/json"}, method="POST")
        with urlopen(request, timeout=15) as response:
            sample_rate = int(response.headers["X-Sample-Rate"])
            pcm = response.read()
        path = destination / ("piper-" + identifier + ".wav")
        with wave.open(str(path), "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(sample_rate)
            wav.writeframes(pcm)
        manifest.append({"id": identifier, "file": path.name, "text": text, "sampleRate": sample_rate,
                         "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    (destination / "piper-commands.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
