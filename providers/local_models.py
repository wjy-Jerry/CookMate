"""Local SmolVLM chat and Piper PCM endpoints used by the CookMate gateway."""
import argparse
import base64
import io
import json
import os
import shutil
import tempfile
import threading
import sys
from time import perf_counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Vision:
    def __init__(self, directory, device, threads, *, image_splitting=True):
        import torch
        from PIL import Image
        from transformers import AutoModelForImageTextToText, AutoProcessor

        torch.set_num_threads(threads)
        self.torch = torch
        self.image = Image
        self.device = device
        self.image_splitting = image_splitting
        self.dtype = torch.float16 if device == "cuda" else torch.float32
        self.processor = AutoProcessor.from_pretrained(directory, local_files_only=True)
        self.processor.image_processor.do_image_splitting = image_splitting
        self.model = AutoModelForImageTextToText.from_pretrained(
            directory, local_files_only=True, torch_dtype=self.dtype,
            _attn_implementation="sdpa"
        ).to(device).eval()

    def classify(self, message):
        started = perf_counter()
        frame = self.image.open(io.BytesIO(base64.b64decode(message["images"][0], validate=True)))
        if frame.format != "JPEG" or frame.width * frame.height > 512 * 512:
            raise ValueError("Invalid frame")
        chat = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": message["content"]}]}]
        prompt = self.processor.apply_chat_template(chat, add_generation_prompt=True)
        batch = self.processor(text=prompt, images=[frame.convert("RGB")], return_tensors="pt")
        batch = {key: value.to(self.device, dtype=self.dtype) if value.is_floating_point()
                 else value.to(self.device) for key, value in batch.items()}
        width = batch["input_ids"].shape[-1]
        prepared = perf_counter()
        with self.torch.inference_mode():
            generated = self.model.generate(**batch, do_sample=False, max_new_tokens=16,
                                            return_dict_in_generate=True, output_scores=True)
            tail = generated.sequences[0][width:].tolist()
            special = set(self.processor.tokenizer.all_special_ids)
            scores = [self.torch.log_softmax(score[0].float(), dim=0)[token]
                      for score, token in zip(generated.scores, tail) if token not in special]
            sequence_score = self.torch.stack(scores).mean().exp().item() if scores else None
        finished = perf_counter()
        return {
            "message": {"content": self.processor.decode(tail, skip_special_tokens=True)},
            "prompt_eval_count": width,
            "eval_count": len(tail),
            "sequence_score": sequence_score,
            "timing_ms": {"prepare": (prepared - started) * 1000,
                          "inference": (finished - prepared) * 1000}
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vision")
    parser.add_argument("--piper")
    parser.add_argument("--piper-lib", help="Optional project-local pip --target path")
    parser.add_argument("--espeak-data", help="Override Piper eSpeak data directory")
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--no-image-splitting", action="store_true")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8091)
    args = parser.parse_args()
    if not (args.vision or args.piper):
        parser.error("provide --vision, --piper, or both")
    vision = (Vision(args.vision, args.device, args.threads, image_splitting=not args.no_image_splitting)
              if args.vision else None)
    speech_temp = None
    if args.piper:
        if args.piper_lib:
            sys.path.append(args.piper_lib)
        from piper import PiperVoice
        from piper.phonemize_espeak import ESPEAK_DATA_DIR
        data = Path(args.espeak_data or ESPEAK_DATA_DIR).resolve()
        if os.name == "nt" and not str(data).isascii():
            speech_temp = tempfile.TemporaryDirectory(prefix="cookmate-espeak-")
            target = Path(speech_temp.name) / "espeak-ng-data"
            if not str(target).isascii():
                parser.error("pass --espeak-data pointing to an ASCII directory on Windows")
            shutil.copytree(data, target)
            data = target
        if not (data / "phontab").is_file():
            parser.error("Piper eSpeak data missing phontab")
        voice = PiperVoice.load(args.piper, espeak_data_dir=data)
        next(iter(voice.synthesize("Ready.")))
    else:
        voice = None

    vision_slot = threading.Lock()
    tts_slot = threading.BoundedSemaphore(2)

    class Handler(BaseHTTPRequestHandler):
        def respond(self, status, value):
            payload = json.dumps(value).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            if self.path == "/health":
                return self.respond(200, {"vision": vision is not None, "piper": voice is not None,
                                          "device": args.device if vision else None})
            self.respond(404, {"error": "not found"})

        def do_POST(self):
            if self.path not in ("/api/chat", "/tts"):
                return self.respond(404, {"error": "not found"})
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 760_000:
                    raise ValueError("request size")
                payload = json.loads(self.rfile.read(size))
                if self.path == "/api/chat":
                    if not vision:
                        return self.respond(503, {"error": "vision disabled"})
                    if not vision_slot.acquire(blocking=False):
                        return self.respond(429, {"error": "vision busy"})
                    try:
                        response = vision.classify(payload["messages"][0])
                    finally:
                        vision_slot.release()
                    return self.respond(200, response)
                if not voice:
                    return self.respond(503, {"error": "tts disabled"})
                phrase = payload["text"]
                if not isinstance(phrase, str) or not phrase.strip() or len(phrase) > 450:
                    raise ValueError("invalid text")
                if not tts_slot.acquire(blocking=False):
                    return self.respond(429, {"error": "tts busy"})
                try:
                    self.stream_voice(phrase)
                finally:
                    tts_slot.release()
            except (BrokenPipeError, ConnectionResetError):
                return
            except (ValueError, TypeError, IndexError, KeyError, OSError):
                if not getattr(self, "voice_started", False):
                    self.respond(400, {"error": "invalid input"})
            except Exception as exc:
                self.log_error("provider error: %s", type(exc).__name__)
                if not getattr(self, "voice_started", False):
                    self.respond(500, {"error": "inference failed"})

        def stream_voice(self, phrase):
            started = perf_counter()
            chunks = iter(voice.synthesize(phrase))
            first = next(chunks)
            self.voice_started = True
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("X-Sample-Rate", str(first.sample_rate))
            self.send_header("X-CookMate-Synthesis-Ms", f"{(perf_counter() - started) * 1000:.3f}")
            self.end_headers()
            self.write_chunk(first)
            for chunk in chunks:
                self.write_chunk(chunk)

        def write_chunk(self, chunk):
            pcm = chunk.audio_int16_bytes
            stride = (chunk.sample_rate // 50) * 2
            for offset in range(0, len(pcm), stride):
                self.wfile.write(pcm[offset:offset + stride])
            self.wfile.flush()

    with ThreadingHTTPServer((args.host, args.port), Handler) as service:
        print(f"CookMate models at http://{args.host}:{service.server_port}", flush=True)
        try:
            service.serve_forever()
        finally:
            if speech_temp is not None:
                speech_temp.cleanup()


if __name__ == "__main__":
    main()
