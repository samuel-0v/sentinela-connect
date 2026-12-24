"""Private Termux session, independent of the desktop Secret Service."""
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace

attrs = {"app": "sentinela-sd"}


def target():
    base = Path(__file__).resolve().parent.parent
    if attrs["app"] == "sentinela-connect-trial":
        base /= "trial"
    return base / "yoosee-session.json"


def load():
    file = target()
    if not file.exists():
        return None
    identifier, token = json.loads(file.read_text())
    return SimpleNamespace(access_id=identifier, access_token=token)


def save(account):
    file = target()
    with tempfile.NamedTemporaryFile(mode="w", dir=file.parent, delete=False) as out:
        json.dump([account.access_id, account.access_token], out)
    os.replace(out.name, file)


def clear():
    target().unlink(missing_ok=True)
