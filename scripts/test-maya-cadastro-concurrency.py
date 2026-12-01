"""Verifica o OK simultâneo em conexões independentes no Postgres descartável de CI."""
import json
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

def query(statement, **params):
    command = ["psql", "-h", "127.0.0.1", "-p", os.environ.get("PGPORT", "54322"),
               "-U", "postgres", "-d", "postgres", "-XqAt", "-v", "ON_ERROR_STOP=1"]
    for key, value in params.items():
        command.extend(["-v", f"{key}={value}"])
    env = {**os.environ, "PGPASSWORD": os.environ.get("PGPASSWORD", "postgres"), "PGCONNECT_TIMEOUT": "5"}
    result = subprocess.run(command, input=statement, capture_output=True, text=True, env=env, timeout=20)
    if result.returncode:
        raise RuntimeError(result.stderr)
    return result.stdout.strip()

def run():
    actor, key = uuid4(), uuid4()
    name = "Cliente Teste " + "".join(chr(97 + int(c, 16)) for c in key.hex[:10])
    phone = f"319{key.int % 100_000_000:08d}"
    query("insert into auth.users(id) values (:'actor'); "
          "insert into public.staff_profiles(user_id,display_name,role) values (:'actor','Operadora fictícia','colaborador');",
          actor=actor)
    def call(action, ticket=""):
        result = query("set role authenticated; set request.jwt.claim.sub = :'actor'; "
                       "select public.bc_maya_cadastro(:'action',:'key',:'name',:'phone',false,nullif(:'ticket','')::uuid);",
                       actor=actor, action=action, key=key, name=name, phone=phone, ticket=ticket)
        return json.loads(result)
    prepared = call("prepare")
    assert prepared["state"] == "ready", prepared
    barrier = Barrier(8)
    def confirm(_):
        barrier.wait(timeout=5)
        return call("confirm", prepared["ticket"])
    with ThreadPoolExecutor(max_workers=8) as clients:
        results = list(clients.map(confirm, range(8)))
    assert all(r["state"] == "saved" for r in results), results
    assert len({r["id"] for r in results}) == 1, results
    assert query("select count(*) from public.clientes where created_by=:'actor';", actor=actor) == "1"
    print("Oito confirmações concorrentes retornaram a mesma ficha.")

if __name__ == "__main__":
    run()
