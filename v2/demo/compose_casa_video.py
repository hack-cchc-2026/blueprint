#!/usr/bin/env python3
"""
Combina los frames con marcas de tiempo exactas (frames.ffconcat) con los audios
de ElevenLabs usando el mismo pipeline 100% sincronizado (48kHz stereo + adelay + fps=30).
"""
import json
import subprocess
import sys
from pathlib import Path

DEMO_DIR = Path(__file__).parent
OUT_DIR = DEMO_DIR / "out_v2"
AUDIO_DIR = DEMO_DIR / "audio_v2"
FFCONCAT = OUT_DIR / "frames.ffconcat"
TIMELINE_FILE = OUT_DIR / "timeline.json"
FINAL_MP4 = OUT_DIR / "dextraba-casa-los-robles-demo-1080p.mp4"


def main():
    if not FFCONCAT.exists():
        print(f"ERROR: No existe {FFCONCAT}", file=sys.stderr)
        sys.exit(1)
    if not TIMELINE_FILE.exists():
        print(f"ERROR: No existe {TIMELINE_FILE}", file=sys.stderr)
        sys.exit(1)

    timeline = json.loads(TIMELINE_FILE.read_text(encoding="utf-8"))
    inputs = ["-f", "concat", "-safe", "0", "-i", str(FFCONCAT)]
    filter_parts = []
    mix_labels = []

    for idx, entry in enumerate(timeline, start=1):
        scene = entry["scene"]
        start_ms = max(0, int(entry.get("startMs", round(entry["startSec"] * 1000))))
        mp3 = AUDIO_DIR / f"{scene}.mp3"
        if not mp3.exists():
            print(f"ERROR: Falta audio {mp3}", file=sys.stderr)
            sys.exit(1)
        inputs += ["-i", str(mp3)]
        lbl = f"a{idx}"
        filter_parts.append(
            f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={start_ms}|{start_ms}[{lbl}]"
        )
        mix_labels.append(f"[{lbl}]")

    filter_parts.append(
        f"{''.join(mix_labels)}amix=inputs={len(mix_labels)}:duration=longest:dropout_transition=0:normalize=0,"
        f"loudnorm=I=-16:TP=-1.5:LRA=11[aout]"
    )
    filter_parts.append(
        "[0:v]scale=1920:1080:flags=lanczos,fps=30,format=yuv420p[vout]"
    )

    cmd = [
        "ffmpeg",
        "-y",
        *inputs,
        "-filter_complex",
        ";".join(filter_parts),
        "-map",
        "[vout]",
        "-map",
        "[aout]",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "18",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "48000",
        "-movflags",
        "+faststart",
        "-shortest",
        str(FINAL_MP4),
    ]
    print("Running ffmpeg exact-sync composition...")
    subprocess.run(cmd, check=True)
    print(f"SUCCESS: {FINAL_MP4}")


if __name__ == "__main__":
    main()
