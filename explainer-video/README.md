# Project ATLAS — Blackboard Explainer Video

An ~8.5-minute chalkboard-style explainer for **Project ATLAS** (ESS KS Life Tech),
narrated end to end in an educational-explainer voice.

## Layout

| Path                  | Purpose                                                              |
| --------------------- | -------------------------------------------------------------------- |
| `storyboard.json`     | Source of truth: 11 scenes, chalk-overlay copy, narration script, art prompts |
| `render.py`           | Renders each scene to 1920x1080 H.264/AAC, then losslessly concatenates `ATLAS-explainer.mp4` |
| `serve.py`            | Tiny HTTP server (port 8000, Range-aware) with a player page + download link |
| `setup-tools.sh`      | Installs the throwaway toolchain: static ffmpeg + Caveat chalk font  |
| `frames/*.jpg`        | Chalkboard artwork — **untracked, un-ignored** (persists between sessions, never committed) |
| `audio/*.mp3`         | Narration clips — same persistence rule as frames                    |
| `ATLAS-explainer.mp4` | Final film — same persistence rule                                   |
| `/tmp/atlas-clips/`   | Per-scene intermediates (outside the repo, deleted freely)           |

### Why the media is un-ignored but never committed

Arena snapshots prune gitignored files and anything outside the repo at turn end,
and cap persisted artifacts near 128 MB. Frames/audio/MP4 therefore stay
**untracked and un-ignored** inside the repo (small enough in aggregate: JPG
frames + 64 kbps narration + a CRF-27 encode ≈ 80 MB), while every intermediate
(scene clips, QA stills, drawtext text files) is gitignored or kept in `/tmp`.

## Rebuilding in a fresh session

```bash
./setup-tools.sh          # ffmpeg + fonts (not persisted between sessions)
python3 render.py 00-title   # one scene by id
python3 render.py            # all scenes + concat -> ATLAS-explainer.mp4
python3 serve.py &           # http://0.0.0.0:8000  (player + ?download=1)
```

Scene durations are derived from the narration audio, so re-recording a
narration clip automatically re-times its scene. Narration voices come from the
session's TTS audition (`voice-00`); regeneration is capped at 10 clips/turn.
