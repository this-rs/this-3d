"""Protocol-only tests of the real Harness subprocess with controlled host replies."""
import json
from pathlib import Path
import subprocess
import sys

binary = str(Path(sys.argv[1]).resolve())
document_hash = "1" * 64
receipt = dict(revision=1, documentHash=document_hash, triggerTick=37, passageTick=109,
               controlPassage=None, receiptDigest="2" * 64)
valid = [
    dict(id=1, ok=True, result=dict(proposal="ticket-from-host")),
    dict(id=2, ok=True, result=dict(revision=1, documentHash=document_hash)),
    dict(id=3, ok=True, result=receipt),
    dict(id=4, ok=True, result=dict(acceptance=dict(accepted=True))),
    dict(id=5, ok=False, error="negative-side-force"),
]


def run(stdin):
    proc = subprocess.run(
        [binary], input=stdin, text=True, capture_output=True, timeout=20, check=False,
    )
    return proc, [json.loads(line) for line in proc.stdout.splitlines()]


def encode(rows):
    return "".join(json.dumps(row) + "\n" for row in rows)


proc, output = run(encode(valid))
assert proc.returncode == 0, proc.stderr
assert [message["id"] for message in output[:-1]] == [1, 2, 3, 4, 5]
assert output[1]["args"] == {"baseRevision": 0, "proposal": "ticket-from-host"}
assert output[2]["args"] == dict(revision=1, documentHash=document_hash)
assert output[-1]["replay"] == receipt
assert output[-1]["done"] is True and output[-1]["runStop"] == "refused"
assert output[-1]["negativeRefused"] is True and output[-1]["turns"] == 6

for text, stop_after, expected in [
    (encode([valid[0], dict(id=2, ok=False, error="stale-ticket")]), 2, "stale-ticket"),
    (encode([dict(id=8, ok=True, result=dict(proposal="x"))]), 1, "hors séquence"),
    (encode([*valid[:4], dict(id=5, ok=True, result={})]), 5, "refus attendu"),
    (encode([*valid[:2], dict(id=3, ok=True, result={**receipt, "revision": 0})]), 3, "contrat"),
    (encode([*valid[:2], dict(id=3, ok=True, result={**receipt, "documentHash": "3" * 64})]), 3, "contrat"),
    (encode([*valid[:2], dict(id=3, ok=True, result={**receipt, "triggerTick": None})]), 3, "contrat"),
    (encode(valid[:2]), 3, "manquante"),
    ("x" * (64 * 1024 + 10) + "\n", 1, "hors limite"),
]:
    proc, output = run(text)
    assert proc.returncode != 0 and expected in proc.stderr, proc.stderr
    assert len(output) == stop_after and not any("done" in msg for msg in output), output

print("9 protocol cases passed, including absence and stale/malformed replay receipts.")
