import base64, os, secrets
from fastapi.responses import Response
from server import app

MDP = os.environ["APP_PASSWORD"]  # le serveur refuse de démarrer sans mot de passe

@app.middleware("http")
async def mot_de_passe(request, call_next):
    try:
        donne = base64.b64decode(request.headers["authorization"].split()[1]).decode().split(":", 1)[1]
    except Exception:
        donne = ""
    if not secrets.compare_digest(donne.encode(), MDP.encode()):
        return Response(status_code=401, headers={"WWW-Authenticate": 'Basic realm="SGR"'})
    return await call_next(request)
