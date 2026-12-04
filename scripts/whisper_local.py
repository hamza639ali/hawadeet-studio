# Free local transcription with word timings (used on GitHub Actions when Groq is missing or fails).
import sys, json
from faster_whisper import WhisperModel
audio, lang, model = sys.argv[1], (sys.argv[2] or None), (sys.argv[3] if len(sys.argv) > 3 else "small")
m = WhisperModel(model, device="cpu", compute_type="int8")
segs, _ = m.transcribe(audio, language=lang, word_timestamps=True, vad_filter=True)
words = []
for s in segs:
    for w in (s.words or []):
        t = w.word.strip()
        if t:
            words.append({"w": t, "s": round(w.start, 3), "e": round(w.end, 3)})
print(json.dumps(words, ensure_ascii=False))
