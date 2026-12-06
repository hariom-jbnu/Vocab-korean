"""Build the real Anki packages the importer tests read.

Synthetic fixtures miss details that only Anki's own writer produces (a WAL
header, the `unicase` collation, zstd-packed media), so these two small decks
come from Anki's Python library itself:

    python3 -m venv /tmp/ankienv
    /tmp/ankienv/bin/pip install anki
    /tmp/ankienv/bin/python scripts/make-anki-fixtures.py src/server/importers/fixtures

Each deck holds three Basic notes in "Korean::Audio test"; two of them play a
short WAV tone and a third media file is in the collection but unused.
"""

import io
import math
import os
import struct
import sys
import tempfile
import wave

from anki.collection import Collection, ExportAnkiPackageOptions


def tone(freq: int) -> bytes:
    buf = io.BytesIO()
    w = wave.open(buf, "wb")
    w.setnchannels(1)
    w.setsampwidth(1)
    w.setframerate(8000)
    w.writeframes(bytes(128 + int(100 * math.sin(2 * math.pi * freq * i / 8000)) for i in range(400)))
    w.close()
    return buf.getvalue()


def main(out: str) -> None:
    os.makedirs(out, exist_ok=True)
    with tempfile.TemporaryDirectory() as work:
        col = Collection(os.path.join(work, "collection.anki2"))
        did = col.decks.id("Korean::Audio test")
        model = col.models.by_name("Basic")
        for term, meaning, freq in [("학교", "school", 440), ("친구", "friend", 550), ("물", "water", None)]:
            note = col.new_note(model)
            note["Front"] = term
            if freq:
                name = col.media.write_data(f"{term}.wav", tone(freq))
                note["Front"] = f"{term} [sound:{name}]"
            note["Back"] = meaning
            col.add_note(note, did)
        col.media.write_data("unused.wav", tone(660))
        for legacy, name in ((False, "anki-modern.apkg"), (True, "anki-legacy.apkg")):
            path = os.path.join(out, name)
            options = ExportAnkiPackageOptions(with_scheduling=False, with_deck_configs=False, with_media=True, legacy=legacy)
            col.export_anki_package(out_path=path, options=options, limit=None)
            print(path, os.path.getsize(path), "bytes")
        col.close()


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "src/server/importers/fixtures")
