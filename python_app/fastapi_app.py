import os
from pathlib import Path
from urllib.parse import parse_qs

from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .server import get_dist_dir, handle_api_request

app = FastAPI(
    title="نظام مراقبة جودة الشبكة والإنترنت والتنبؤ بالاختناق",
    version="1.0.0",
)


@app.api_route("/api/{full_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def api_proxy(full_path: str, request: Request) -> Response:
    if request.method == "OPTIONS":
        return Response(
            status_code=204,
            headers={
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type, X-File-Name",
            },
        )
    body = await request.body()
    port = int(os.environ.get("PORT", "8000"))
    query = parse_qs(str(request.url.query))
    status, headers, payload = handle_api_request(
        request.method,
        f"/api/{full_path}",
        query,
        body,
        port,
    )
    return Response(content=payload, status_code=status, headers=headers)


dist_dir: Path = get_dist_dir()
if dist_dir.is_dir():
    assets_dir = dist_dir / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{spa_path:path}")
    async def spa_fallback(spa_path: str) -> Response:
        candidate = (dist_dir / spa_path).resolve() if spa_path else (dist_dir / "index.html").resolve()
        try:
            candidate.relative_to(dist_dir.resolve())
        except ValueError:
            return JSONResponse({"error": "Forbidden"}, status_code=403)
        if candidate.is_file():
            return FileResponse(str(candidate))
        index_path = dist_dir / "index.html"
        if index_path.is_file():
            return FileResponse(str(index_path))
        return JSONResponse({"error": "Frontend build dist/index.html missing"}, status_code=404)
