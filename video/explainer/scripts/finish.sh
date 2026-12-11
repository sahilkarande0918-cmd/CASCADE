#!/usr/bin/env bash
# Normalises loudness (-14 LUFS, -1.5 dBTP) and writes the site's web, 720p, poster and captions files.
set -e
IN=renders/cascade-explainer-v2.mp4; OUT=renders/cascade-explainer.mp4; SITE=../../public/video
J=$(ffmpeg -hide_banner -nostats -i $IN -af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/{/,/}/p')
read -r I TP LRA TH OFF <<<"$(echo "$J" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(['input_i','input_tp','input_lra','input_thresh','target_offset'].map(k=>j[k]).join(' '))})")"
ffmpeg -v error -y -i $IN -c:v copy -af "loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=$I:measured_TP=$TP:measured_LRA=$LRA:measured_thresh=$TH:offset=$OFF:linear=true" -c:a aac -b:a 192k -ar 48000 -movflags +faststart $OUT
ffmpeg -hide_banner -nostats -i $OUT -af ebur128=peak=true -f null - 2>&1 | grep -A14 Summary | grep -E " I:| Peak:"
ffmpeg -v error -y -i $OUT -c:v libx264 -preset slow -crf 23 -maxrate 5M -bufsize 10M -pix_fmt yuv420p -c:a aac -b:a 160k -movflags +faststart $SITE/cascade-explainer.mp4
ffmpeg -v error -y -i $OUT -vf scale=1280:720 -c:v libx264 -preset slow -crf 25 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart $SITE/cascade-explainer-720.mp4
ffmpeg -v error -y -ss 19.6 -i $OUT -frames:v 1 -q:v 3 $SITE/cascade-explainer-poster.jpg
cp assets/vo/captions.vtt $SITE/cascade-explainer.vtt
cp $OUT ../../cascade-explainer-2min.mp4
ffprobe -v error -show_entries format=duration -of csv=p=0 $OUT
