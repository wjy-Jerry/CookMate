"""Download the public model files used for the CookMate benchmark, and verify key hashes."""
import hashlib
import sys
from pathlib import Path

from huggingface_hub import hf_hub_download, snapshot_download

VISION = "HuggingFaceTB/SmolVLM-256M-Instruct"
VISION_REVISION = "d039ab0d4b9311b617e8ffec1d06c8464364aeb3"
SPEECH = "rhasspy/piper-voices"
SPEECH_REVISION = "217ddc7"
VOICE = "en_US-lessac-medium.onnx"
DIGESTS = {
    "model.safetensors": "74dea5904032e5ae99a2e0eef5179e6ac0f1dedc3ab0c7c2a5d4d387c843203e",
    VOICE: "5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f",
    VOICE + ".json": "efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0",
}


def verify(path):
    with path.open("rb") as handle:
        actual = hashlib.file_digest(handle, "sha256").hexdigest()
    if actual != DIGESTS[path.name]:
        raise RuntimeError(f"Unexpected contents: {path}")


def main():
    destination = Path(sys.argv[1] if len(sys.argv) > 1 else "models").resolve()
    snapshot_download(VISION, revision=VISION_REVISION, local_dir=destination / "smolvlm",
                      allow_patterns=["*.json", "*.safetensors", "*.txt", "*.jinja"], token=False)
    verify(destination / "smolvlm" / "model.safetensors")
    speech = destination / "piper"
    speech.mkdir(parents=True, exist_ok=True)
    for filename in (VOICE, VOICE + ".json"):
        cached = Path(hf_hub_download(SPEECH, filename, subfolder="en/en_US/lessac/medium",
                                     revision=SPEECH_REVISION, token=False))
        target = speech / filename
        if not target.exists():
            target.write_bytes(cached.read_bytes())
        verify(target)
    print(destination)


if __name__ == "__main__":
    main()
