#!/usr/bin/env bash
# Builds the Grand Piano instrument pack from Salamander Grand Piano V3 (CC-BY 3.0, Alexander Holm).
# Source: https://github.com/sfzinstruments/SalamanderGrandPiano
# Output: public/instruments/grand-piano/{instrument.json, *.ogg}  (Ogg Opus 96 kbps stereo, 48 kHz)
#
# Standard pack: 30 notes (every minor third from A0), 5 of 16 velocity layers,
# truncated by register with a fade-out (low 9 s, mid 6 s, high 3.5 s).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${SALAMANDER_DIR:-/tmp/salamander}"
OUT="$ROOT/public/instruments/grand-piano"
BASE="https://raw.githubusercontent.com/sfzinstruments/SalamanderGrandPiano/master/Samples"
LAYERS=(3 6 9 12 16)
mkdir -p "$SRC" "$OUT"

notes=(A0)
for o in 1 2 3 4 5 6 7; do notes+=("C$o" "D#$o" "F#$o" "A$o"); done
notes+=(C8)

midi() { # note name → MIDI number
  local n="${1%[0-9]}" o="${1: -1}"
  local -A pc=([C]=0 [C#]=1 [D]=2 [D#]=3 [E]=4 [F]=5 [F#]=6 [G]=7 [G#]=8 [A]=9 [A#]=10 [B]=11)
  echo $(( (o + 1) * 12 + ${pc[$n]} ))
}

zones=()
for n in "${notes[@]}"; do
  m=$(midi "$n")
  if   (( m < 48 )); then dur=9; elif (( m < 72 )); then dur=6; else dur=3.5; fi
  fade_start=$(echo "$dur - 0.6" | bc)
  for v in "${LAYERS[@]}"; do
    src="$SRC/${n}v${v}.flac"
    [[ -s "$src" ]] || curl -sfL -o "$src" "$BASE/${n//#/%23}v${v}.flac"
    file="${n//#/s}v${v}.ogg"
    ffmpeg -v error -y -i "$src" -t "$dur" -af "afade=t=out:st=${fade_start}:d=0.6" -ar 48000 -c:a libopus -b:a 96k "$OUT/$file"
    zones+=("{\"file\":\"$file\",\"root\":$m,\"layer\":$v}")
  done
done

cat > "$OUT/instrument.json" <<JSON
{
  "id": "keys.grand-piano",
  "name": "Grand Piano",
  "version": "1.0.0-std",
  "range": { "low": 21, "high": 108 },
  "velocityLayers": [$(IFS=,; echo "${LAYERS[*]}")],
  "sourceLayers": 16,
  "release": 0.45,
  "zones": [$(IFS=,; echo "${zones[*]}")],
  "license": [{
    "source": "Salamander Grand Piano V3",
    "author": "Alexander Holm",
    "license": "CC-BY-3.0",
    "url": "https://github.com/sfzinstruments/SalamanderGrandPiano",
    "changes": "5 of 16 velocity layers, truncated and faded, encoded to Opus 96 kbps"
  }]
}
JSON
echo "built $(ls "$OUT"/*.ogg | wc -l) samples, $(du -sh "$OUT" | cut -f1)"
