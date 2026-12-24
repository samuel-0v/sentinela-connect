"""Consulta as câmeras sem abrir uma transmissão nem acessar o cartão."""
import asyncio
import json
import sys
import os
from pathlib import Path
import tempfile

from yoosee import IotSession, sd_session
from yoosee_cloud.cloud_devices import device_names, fetch_device_list
from yoosee_cloud.login import account_login, load_app_keys, LoginFailed


def catalog_names(response):
    result = {}
    for device_id, value in device_names(response).items():
        name = " ".join(value.split())
        if name and name != device_id:
            result[device_id] = name[:32]
    return result


def name_file():
    base = Path(__file__).resolve().parents[1] / "data"
    if os.getenv("SENTINELA_TRIAL") == "1":
        base = base / "trial"
    return base / "yoosee-names.json"


def remember(names):
    target = name_file()
    with tempfile.NamedTemporaryFile(mode="w", dir=target.parent, delete=False) as out:
        json.dump(names, out, ensure_ascii=False)
    os.replace(out.name, target)


async def discover():
    if os.getenv("SENTINELA_TRIAL") == "1":
        sd_session.attrs = {"app": "sentinela-connect-trial"}
    form = json.load(sys.stdin)
    if form.get("email"):
        account = await account_login(load_app_keys(), form["email"], form["password"], form["region"])
    else:
        account = sd_session.load()
    if not account:
        return {"error": "Entre na conta Yoosee para localizar as câmeras."}
    names = {}
    if form.get("email"):
        try:
            response = await asyncio.wait_for(fetch_device_list(
                account, load_app_keys(), form["email"], form["region"]), 12)
            names = catalog_names(response)
            del response
        except Exception:
            # An unavailable catalog must not prevent live camera discovery.
            pass
    else:
        try:
            names = json.loads(name_file().read_text())
        except (OSError, ValueError):
            pass
    session = IotSession(account)
    try:
        await asyncio.wait_for(session.start(), 40)
        devices = [{"deviceId": str(d.device_id), "online": bool(d.online)} for d in session.devices]
        if form.get("email"):
            sd_session.save(account)
            remember({d["deviceId"]: names[d["deviceId"]] for d in devices if d["deviceId"] in names})
        for device in devices:
            name = names.get(device["deviceId"])
            if name:
                device["yooseeName"] = name
        return {"devices": devices}
    finally:
        session.close()


if __name__ == "__main__":
    try:
        result = asyncio.run(discover())
    except LoginFailed:
        result = {"error": "O Yoosee recusou o login. Confira e-mail, senha e país."}
    except Exception:
        result = {"error": "Não foi possível consultar o Yoosee. Verifique a conexão e renove a sessão se necessário."}
    print(json.dumps(result))
