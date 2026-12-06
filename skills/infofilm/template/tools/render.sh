#!/usr/bin/env bash
# Render the whole film: timeline → lint → typecheck → video → loudness-normalised master + subtitles.
#   tools/render.sh              every format in film.json "formats" (the first → <slug>.mp4, others → <slug>-1x1.mp4 …)
#   tools/render.sh 1:1          just this format
# OUTDIR (default: film.json "outDir", else out/) gets the master and Remotion's temp files — point
# it at a disk with room: a 12-minute film needs ~1.5 GB for the master plus several GB of temp.
# CONCURRENCY is how many frames are drawn at once. A render costs about 1.7 GB plus 150 MB per
# frame at a time, so the default follows the machine's memory: 2 with 8 GB or less, 3 up to 12 GB,
# else 4 (more than the fast cores is slower). LOW_MEMORY=1 draws all frames before it encodes them:
# a little less memory, for a Mac that is critically short. Never run two renders at once.
# REMOTION_GL (default angle) draws with the graphics card: about a quarter faster than Chrome's
# software renderer on an M4, same picture. REMOTION_GL=swangle falls back to software.
# BROWSER_EXECUTABLE uses an installed Chrome instead of Remotion's download.
# RENDER_SH=4 (the Infofilm app replaces a film's older copy of this file with the skill's current one)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

SLUG=$(python3 -c "import json;print(json.load(open('film.json')).get('slug','film'))")
OUT=${OUTDIR:-$(python3 -c "import json;print(json.load(open('film.json')).get('outDir','out'))")}
[[ "$OUT" = /* ]] || OUT="$ROOT/$OUT"
mkdir -p "$OUT/tmp"
export TMPDIR="$OUT/tmp/"
FREE=$(df -Pk "$OUT" | awk 'NR==2{print int($4/1048576)}')
echo "rendering to $OUT ($FREE GB free)"
[[ $FREE -ge 8 ]] || echo "WARNING: less than 8 GB free on the output disk"
FORMATS=${1:-$(python3 -c "import json;print(' '.join(json.load(open('film.json')).get('formats',['16:9'])))")}
MAIN=$(python3 -c "import json;print(json.load(open('film.json')).get('formats',['16:9'])[0])")
# extra flags for Remotion: an installed Chrome, and low-memory mode
MORE=()
[[ -n "${BROWSER_EXECUTABLE:-}" ]] && MORE+=(--browser-executable="$BROWSER_EXECUTABLE")
RAM_GB=$(( $( (sysctl -n hw.memsize 2>/dev/null || awk '/MemTotal/{print $2*1024}' /proc/meminfo 2>/dev/null || echo 17179869184) | head -1) / 1073741824 ))
if [[ -z "${CONCURRENCY:-}" ]]; then
  if [[ $RAM_GB -le 8 ]]; then CONCURRENCY=2; elif [[ $RAM_GB -le 12 ]]; then CONCURRENCY=3; else CONCURRENCY=4; fi
fi
[[ "${LOW_MEMORY:-0}" == 1 ]] && MORE+=(--disallow-parallel-encoding)
echo "$RAM_GB GB memory: $CONCURRENCY frames at a time$([[ "${LOW_MEMORY:-0}" == 1 ]] && echo ", low-memory mode" || true)"

for FMT in $FORMATS; do
NAME=$SLUG
[[ "$FMT" == "$MAIN" ]] || NAME="$SLUG-${FMT/:/x}"
echo "── $FMT → $NAME.mp4"
FORMAT=$FMT python3 tools/build_timeline.py
python3 tools/lint_cues.py || { echo "fix the cues first"; exit 1; }
RAW="$OUT/$NAME.raw.mp4"
FINAL="$OUT/$NAME.mp4"
cd video
npx tsc --noEmit -p .
npx remotion render src/index.ts Film "$RAW" \
  --codec=h264 --crf=19 --pixel-format=yuv420p --audio-codec=aac --audio-bitrate=320k \
  --concurrency="$CONCURRENCY" --gl="${REMOTION_GL:-angle}" ${MORE[@]+"${MORE[@]}"}  # bash 3.2 (macOS) and set -u: an empty array needs this form
cd "$ROOT"

# YouTube target: -14 LUFS integrated, -1 dBTP. Two-pass loudnorm, the video stream is copied.
# (-vn: the first pass only measures the sound, so the picture is not decoded)
STATS=$(ffmpeg -hide_banner -i "$RAW" -vn -af loudnorm=I=-14:TP=-1:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
get() { echo "$STATS" | python3 -c "import sys,json;print(json.load(sys.stdin)['$1'])"; }
ffmpeg -v error -y -i "$RAW" -c:v copy \
  -af "loudnorm=I=-14:TP=-1:LRA=11:measured_I=$(get input_i):measured_TP=$(get input_tp):measured_LRA=$(get input_lra):measured_thresh=$(get input_thresh):linear=true" \
  -c:a aac -b:a 320k -ar 48000 -movflags +faststart "$FINAL"
rm -f "$RAW"
ls -la "$FINAL"
done

# leave the timeline in the main format, for the studio and the stills
[[ "$FMT" == "$MAIN" ]] || python3 tools/build_timeline.py >/dev/null
rm -rf "$OUT/tmp"
python3 tools/make_srt.py "$OUT/$SLUG.srt"
ls -la "$OUT/$SLUG.srt"
