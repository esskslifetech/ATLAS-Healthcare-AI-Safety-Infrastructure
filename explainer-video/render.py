#!/usr/bin/env python3
"""
Project ATLAS — blackboard explainer video renderer.

Pass 1: for every scene, render a 1920x1080 H.264/AAC clip from
        (a) a generated chalkboard PNG  -> slow Ken-Burns zoompan
        (b) chalk drawtext overlays     -> Caveat handwriting font
        (c) the scene's TTS narration   -> delayed + faded
Pass 2: concat all clips with the concat demuxer (no re-encode).
"""
import json
import math
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
FFMPEG = "/home/user/video-tools/bin/ffmpeg"
FDIR = "/home/user/video-tools/fonts"
BOLD = f"{FDIR}/Caveat-Bold.ttf"
SEMI = f"{FDIR}/Caveat-SemiBold.ttf"
REG = f"{FDIR}/Caveat-Regular.ttf"

W, H, FPS = 1920, 1080, 30
# intermediates live outside the repo so they never enter the turn snapshot
CLIPS = "/tmp/atlas-clips"
LEAD = 0.55     # seconds of board before narration starts
TAIL = 0.85     # seconds of board after narration ends
XFADE = 0.60    # fade in / out length

CHALK_WHITE = "0xF4F1E8"
CHALK_CREAM = "0xE8DCC0"
CHALK_YELLOW = "0xFFE7A3"
CHALK_BLUE = "0xA9CCE8"

SCENES = json.load(open(os.path.join(ROOT, "storyboard.json")))["scenes"]


def audio_dur(path):
    r = subprocess.run([FFMPEG, "-i", path, "-f", "null", "-"],
                       capture_output=True, text=True)
    d = 0.0
    for line in (r.stderr + r.stdout).splitlines():
        if "time=" in line:
            h, m, s = line.split("time=")[1].split()[0].split(":")
            d = int(h) * 3600 + int(m) * 60 + float(s)
    return d


def textfile(scene_id, kind, text):
    os.makedirs(os.path.join(ROOT, "text"), exist_ok=True)
    p = os.path.join(ROOT, "text", f"{scene_id}-{kind}.txt")
    open(p, "w").write(text)
    return p


def dt(font, tf, size, color, alpha, x, y):
    """One drawtext filter, centred horizontally when x is None."""
    xpos = "(w-text_w)/2" if x is None else x
    return (f"drawtext=fontfile='{font}':textfile='{tf}':fontsize={size}"
            f":fontcolor={color}@{alpha}:x={xpos}:y={y}"
            f":line_spacing=8:alpha='{ALPHA_IN}'")


# chalk text fades in with the board, then holds
ALPHA_IN = "if(lt(t,1.5),0.25+0.75*min(1,(t-0.45)/1.0),1)"


def grad_band(top=True, height=340, peak=0.62, steps=8):
    """Fake a soft vertical gradient with stacked translucent drawboxes."""
    out = []
    sh = height // steps
    for i in range(steps):
        a = peak * (1 - i / steps) ** 1.5
        y = i * sh if top else H - (i + 1) * sh
        out.append(f"drawbox=x=0:y={y}:w=iw:h={sh}:color=black@{a:.3f}:t=fill")
    return out


def overlay_chain(idx, sc, dur):
    """soft bands + chalk text for one scene."""
    hero = sc["id"] in ("00-title", "10-endcard")
    t_size = 156 if sc["id"] == "00-title" else (126 if hero else 100)
    s_size = 64 if hero else 52
    k_size = 44

    f = grad_band(top=True, height=410 if hero else 345, peak=0.70 if hero else 0.66)
    f += grad_band(top=False, height=250)
    # faint board edge
    f.append("drawbox=x=0:y=0:w=iw:h=ih:color=black@0.14:t=8")

    t_y = 44 if hero else 56
    f.append(dt(BOLD, textfile(sc["id"], "title", sc["title"]),
                t_size, CHALK_WHITE, 0.97, None, t_y))
    # chalk underline
    uw = 640 if hero else 540
    uy = t_y + t_size + 16
    f.append(f"drawbox=x=(w-{uw})/2:y={uy}:w={uw}:h=6:color={CHALK_CREAM}@0.30:t=fill")

    f.append(dt(SEMI, textfile(sc["id"], "sub", sc["subtitle"]),
                s_size, CHALK_CREAM, 0.90, None, uy + 26))
    f.append(dt(REG, textfile(sc["id"], "kick", sc["kicker"]),
                k_size, CHALK_YELLOW, 0.88, None, H - 186))

    # running footer: brand left, chapter right
    f.append(dt(REG, textfile(sc["id"], "brand", "ESS KS Life Tech  ·  Project ATLAS"),
                34, CHALK_WHITE, 0.48, 58, H - 84))
    f.append(dt(REG, textfile(sc["id"], "chap", f"{idx + 1:02d} / {len(SCENES):02d}"),
                34, CHALK_BLUE, 0.55, W - 210, H - 84))
    return ",".join(f)


def build_scene(idx, sc, out_path):
    aud_rel = sc.get("audio", f"audio/scene-{sc['id'][:2]}.mp3")
    adur = audio_dur(os.path.join(ROOT, aud_rel))
    dur = adur + LEAD + TAIL
    nframes = int(math.ceil(dur * FPS))
    rate = 0.145 / max(nframes, 1)

    img = os.path.join(ROOT, os.path.splitext(sc["image"])[0] + ".jpg")
    aud = os.path.join(ROOT, aud_rel)

    vchain = (
        f"[0:v]scale={W * 2}:{H * 2}:force_original_aspect_ratio=increase:flags=lanczos,"
        f"crop={W * 2}:{H * 2},"
        f"zoompan=z='min(1.0+{rate:.9f}*on,1.145)':d={nframes}"
        f":x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={W}x{H}:fps={FPS},"
        f"eq=contrast=1.05:saturation=0.92,"
        f"{overlay_chain(idx, sc, dur)},"
        f"fade=t=in:st=0:d={XFADE},fade=t=out:st={dur - XFADE:.3f}:d={XFADE},"
        f"format=yuv420p[v]"
    )
    aend = LEAD + adur                      # where narration actually stops
    # amix with a silent bed guarantees the audio track is exactly as long as
    # the video track, which keeps the concat pass from drifting.
    achain = (
        f"[1:a]adelay={int(LEAD * 1000)}|{int(LEAD * 1000)},"
        f"afade=t=in:st=0:d=0.30,"
        f"afade=t=out:st={max(aend - 0.45, 0):.3f}:d=0.50,"
        f"aresample=48000:async=1:first_pts=0,"
        f"aformat=sample_fmts=fltp:channel_layouts=stereo[a1];"
        f"[2:a]aformat=sample_fmts=fltp:channel_layouts=stereo[a2];"
        f"[a1][a2]amix=inputs=2:duration=longest:dropout_transition=0,"
        f"volume=2.0[a]"
    )

    cmd = [FFMPEG, "-y",
           "-i", img, "-i", aud,
           "-f", "lavfi", "-t", f"{dur:.3f}",
           "-i", "anullsrc=r=48000:cl=stereo",
           "-filter_complex", vchain + ";" + achain,
           "-map", "[v]", "-map", "[a]",
           "-t", f"{dur:.3f}",
           "-c:v", "libx264", "-preset", "medium", "-crf", "27",
           "-pix_fmt", "yuv420p", "-r", str(FPS),
           "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
           "-movflags", "+faststart",
           out_path]
    print(f"  [{idx + 1:02d}/{len(SCENES):02d}] {sc['id']:<14} {dur:6.2f}s", flush=True)
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stderr[-4000:] + "\n")
        raise SystemExit(f"scene {sc['id']} failed")
    return dur


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else None
    os.makedirs(CLIPS, exist_ok=True)
    manifest, total = [], 0.0
    for i, sc in enumerate(SCENES):
        if only and sc["id"] != only:
            continue
        out = os.path.join(CLIPS, f"{i:02d}-{sc['id']}.mp4")
        d = build_scene(i, sc, out)
        total += d
        manifest.append({"file": out, "dur": d})

    if only:
        print(f"\npreview clip only -> {manifest[0]['file']}")
        return

    listfile = os.path.join(CLIPS, "concat.txt")
    with open(listfile, "w") as fh:
        for m in manifest:
            fh.write(f"file '{m['file']}'\n")

    final = os.path.join(ROOT, "ATLAS-explainer.mp4")
    print(f"\n  concatenating {len(manifest)} clips -> ATLAS-explainer.mp4 "
          f"({total / 60:.2f} min)")
    r = subprocess.run([FFMPEG, "-y", "-f", "concat", "-safe", "0",
                        "-i", listfile, "-c", "copy",
                        "-movflags", "+faststart", final],
                       capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stderr[-3000:] + "\n")
        raise SystemExit("concat failed")
    print(f"  DONE  {os.path.getsize(final) / 1e6:.1f} MB  {total / 60:.2f} min")


if __name__ == "__main__":
    main()
