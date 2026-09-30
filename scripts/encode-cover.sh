#!/bin/zsh
# Encode the cover for the site's project card.
#
#   scripts/encode-cover.sh <master.mkv> <out-dir>
#
# 800x1000 H.264 from the lossless master (scripts/render-cover.mjs
# --master), converted and tagged BT.709 throughout (Chrome decodes an
# untagged clip of this size as BT.709, so a BT.601 conversion shifts every
# colour), one keyframe for the whole loop and its last second encoded at
# the keyframe's quality, so the loop point cannot step; and the first frame
# as the WebP still the card opens on.
set -e
MASTER=$1; OUT=$2
mkdir -p $OUT
COUNT=$(ffprobe -v error -count_frames -select_streams v:0 -show_entries stream=nb_read_frames -of csv=p=0 $MASTER)
TAIL=$((COUNT - 60))
ffmpeg -y -loglevel error -i $MASTER \
  -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" \
  -c:v libx264 -preset slow -crf 23 -profile:v high -level 4.1 \
  -g $COUNT -keyint_min $COUNT -sc_threshold 0 \
  -x264-params "aq-mode=3:zones=$TAIL,$((COUNT - 1)),q=19:colorprim=bt709:transfer=bt709:colormatrix=bt709" \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv \
  -movflags +faststart -an $OUT/amaze-ball.mp4
# The still: the master's first frame, through cwebp (this ffmpeg has no WebP encoder).
ffmpeg -y -loglevel error -i $MASTER -frames:v 1 $OUT/first.png
cwebp -quiet -q 88 -m 6 $OUT/first.png -o $OUT/amaze-ball.webp
rm $OUT/first.png
ls -l $OUT
