"""
Draws the roulette's foods on this computer, free and with no limit, with
FLUX 3 Image Klein (int4) through FastSD CPU's OpenVINO pipeline. Only saves
files; scripts/cut-plate-foods.py then cuts them out for the app.

  %USERPROFILE%\\fastsdcpu\\env\\Scripts\\python scripts/draw-combo-photos-local.py scripts/plate-foods-prompts.json OUT_DIR --steps 3

Can be stopped (Ctrl+C) and run again: a picture already there is skipped, so
to redo a bad one, delete its file. Files are named as comboShareKey names
them (src/engine/comboKey.ts); index.json says which plate each one is.

The model is loaded in two halves, never both at once: the text encoder reads
a batch of prompts and is dropped, then the transformer draws them. That
keeps the peak well under the 8-9 GB the whole pipeline takes, on a 16 GB PC.
"""
import argparse
import ctypes
import gc
import hashlib
import json
import re
import sys
import time
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path.home() / "fastsdcpu" / "src"))
sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

import numpy as np  # noqa: E402
from backend.openvino import ov_flux3_image_klein_pipeline as flux  # noqa: E402

MODEL = "rupeshs/flux3-image-klein-int4-ov"


def share_key(label: str) -> str:
    text = re.sub(r"\s+", " ", unicodedata.normalize("NFC", label).strip())
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def load(name: str, device: str):
    # On the graphics chip the activations overflow without this (see the
    # pipeline's compile); the VAE doesn't need it.
    config = {"PERFORMANCE_HINT": "LATENCY"}
    if device != "CPU" and "vae" not in name:
        config["ACTIVATIONS_SCALE_FACTOR"] = 8.0
    return pipe.core.compile_model(pipe.model_dir / name, device, config).create_infer_request()


def draw(text: np.ndarray, size: int, steps: int, seed: int):
    side = size // flux.DOWNSAMPLING_RATIO
    x = np.random.default_rng(seed).standard_normal((side * side, flux.LATENT_CHANNELS), dtype=np.float32)
    no_ref, no_ref_ids = pipe.encode_references([])
    image_freqs = flux.rope_freqs(flux.image_ids(side, side))
    ref_freqs = flux.rope_freqs(no_ref_ids)
    text_freqs = flux.rope_freqs(flux.text_ids(text.shape[0]))
    pipe.scheduler.set_timesteps(steps)
    for t in pipe.scheduler.timesteps:
        v = pipe.transformer.infer([x, image_freqs, no_ref, ref_freqs, text, text_freqs, np.array([t], np.float32)])[0]
        x = pipe.scheduler.step(v, t, x)
    latent = np.ascontiguousarray(x.reshape(side, side, flux.LATENT_CHANNELS).transpose(2, 0, 1)[None])
    pixels = pipe.vae_decoder.infer([latent])[0][0]
    return flux.Image.fromarray(((np.clip(pixels, -1, 1) + 1) * 127.5).astype(np.uint8).transpose(1, 2, 0))


args = argparse.ArgumentParser()
args.add_argument("plates")
args.add_argument("out")
args.add_argument("--device", default="GPU", help="GPU (the Intel graphics) or CPU")
args.add_argument("--size", type=int, default=640)
args.add_argument("--steps", type=int, default=4)
args.add_argument("--seed", type=int, default=7)
args.add_argument("--limit", type=int, default=10**6)
args.add_argument("--batch", type=int, default=30)
args = args.parse_args()

out = Path(args.out)
out.mkdir(parents=True, exist_ok=True)
index_file = out / "index.json"
index = json.loads(index_file.read_text("utf-8")) if index_file.exists() else {}
plates = json.loads(Path(args.plates).read_text("utf-8"))
todo = [p for p in plates if not (out / f"{share_key(p['name'])}.jpg").exists()][: args.limit]
print(f"{len(plates)} plates, {len(todo)} to draw, {args.device}, {args.size}px")

# Windows would otherwise go to sleep in the middle of a long run. Holds only
# while this process lives; the screen may still turn off.
if sys.platform == "win32":
    ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)

pipe = flux.OVFlux3KleinPipeline.from_pretrained(MODEL, local_files_only=True, compile=False)
made = 0
for start in range(0, len(todo), args.batch):
    batch = todo[start : start + args.batch]
    t = time.time()
    pipe.text_encoder = load(flux.TEXT_ENCODER, args.device)
    texts = [pipe.encode_prompt(p["prompt"]) for p in batch]
    pipe.text_encoder = None
    gc.collect()
    print(f"read {len(batch)} prompts in {time.time() - t:.0f} s")
    t = time.time()
    pipe.transformer = load(flux.TRANSFORMER, args.device)
    pipe.vae_decoder = load(flux.VAE_DECODER, args.device)
    print(f"loaded the model in {time.time() - t:.0f} s")
    for plate, text in zip(batch, texts):
        t = time.time()
        key = share_key(plate["name"])
        # Written under another name first, so a stop halfway leaves no broken file.
        part = out / f"{key}.part"
        draw(text, args.size, args.steps, args.seed).save(part, "JPEG", quality=90)
        part.replace(out / f"{key}.jpg")
        index[key] = plate["name"]
        index_file.write_text(json.dumps(index, ensure_ascii=False, indent=1), "utf-8")
        made += 1
        print(f"{made}/{len(todo)} {plate['name']} | {key[:8]} | {time.time() - t:.0f} s")
    pipe.transformer = pipe.vae_decoder = None
    gc.collect()
print(f"made {made}. Folder: {out}")
