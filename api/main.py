"""
NextGenAML – FastAPI Backend
============================
Main application entry point. Initializes the graph, ML model, risk engine,
and registers all API routers.
"""

from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from loguru import logger
import sys

from api import db
from api.config import settings
from api.security import authorize
from graph_db.manager import GraphManager
from ml.inference import InferenceEngine
from ml.risk_engine import RiskEngine
from api.voice_auth_service import VoiceAuthService
from simulator.seed_accounts import ensure_accounts
from simulator.service import SimulatorService

# ── Global singletons (populated on startup) ──────────
graph_manager = GraphManager()
inference_engine = InferenceEngine(graph_manager, model_type=settings.GNN_MODEL_TYPE)
risk_engine = RiskEngine(graph_manager, inference_engine)
simulator_service = SimulatorService(graph_manager, inference_engine, risk_engine)
voice_auth_service = VoiceAuthService(settings, simulator_service)
simulator_service.voice_auth_service = voice_auth_service

# ── Logging ───────────────────────────────────────────
logger.remove()
logger.add(sys.stderr, level="INFO", format="<green>{time:HH:mm:ss}</green> | <level>{level:<8}</level> | {message}")
logger.add(str(settings.LOGS_DIR / "api.log"), rotation="10 MB", retention="7 days", level="DEBUG")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup: load data → build graph → train model → compute patterns."""
    logger.info("=" * 60)
    logger.info("NextGenAML API starting up ...")

    db.migrate()
    with db.write() as session:
        ensure_accounts(session)

    # 1. Load transaction data
    csv_path = settings.TRANSACTION_CSV
    if csv_path.exists():
        count = graph_manager.load_from_csv(str(csv_path))
        logger.info(f"Loaded {count} transactions from {csv_path.name}")
    else:
        logger.warning(f"Transaction CSV not found at {csv_path}, running with empty graph")

    # 2. Optionally connect to Memgraph
    try:
        graph_manager.connect_memgraph(settings.MEMGRAPH_HOST, settings.MEMGRAPH_PORT)
        graph_manager.sync_to_memgraph()
    except Exception as e:
        logger.warning(f"Memgraph connection skipped: {e}")

    # 3. Initialize ML model
    saved_model = settings.SAVED_MODELS_DIR / "aml_model.pt"
    if not inference_engine.load_model(saved_model):
        logger.info("No saved model found – training from scratch ...")
        inference_engine.initialize()
        inference_engine.save_model(saved_model)

    # 4. Pre-compute pattern detection
    risk_engine.compute_patterns()
    risk_engine.refresh_scores()

    # 5. Optionally replay the simulator ledger into the graph (off by default)
    if settings.SIMULATOR_REPLAY_LEDGER:
        simulator_service.replay_ledger()

    logger.info("NextGenAML API ready!")
    logger.info("=" * 60)

    yield  # app is running

    logger.info("NextGenAML API shutting down")
    simulator_service.shutdown()


# ── App ───────────────────────────────────────────────
app = FastAPI(
    title="NextGenAML API",
    description="Anti-Money Laundering Detection System – Graph Neural Network powered API",
    version="1.0.0",
    lifespan=lifespan,
    dependencies=[Depends(authorize)],
    openapi_url="/openapi.json" if settings.API_DOCS else None,
)
# ── CORS ──────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.FRONTEND_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def never_store_answers(request: Request, call_next):
    """The Back button must not bring private data back after sign-out."""
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


# ── Register routers ─────────────────────────────────
from api.routers import auth, bank, customer, health, simulator

app.include_router(health.router)
app.include_router(auth.router)
app.include_router(customer.router)
app.include_router(bank.router)
app.include_router(simulator.ws_router)

# ── Frontend static files ─────────────────────────────
_frontend_dir = Path(__file__).resolve().parent.parent / "nextgen-frontend" / "out"

if (_frontend_dir / "_next").exists():
    app.mount("/_next", StaticFiles(directory=str(_frontend_dir / "_next")), name="next-assets")


# Pages that moved into the bank console.
OLD_PAGES = {
    "dashboard": "/bank", "sar-report": "/bank/reports",
    **{name: f"/bank/{name}" for name in ("alerts", "fund-flow", "patterns", "behavioral", "monitor", "simulator")},
}


@app.get("/", include_in_schema=False)
@app.get("/{path:path}", include_in_schema=False)
def serve_frontend(request: Request, path: str = ""):
    """Serve the Next.js static export (clean URLs + SPA fallback)."""
    path = path.rstrip("/")
    if path in OLD_PAGES:
        query = f"?{request.url.query}" if request.url.query else ""
        return RedirectResponse(OLD_PAGES[path] + query)
    if path == "api" or path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not found")
    # Static export generates <route>.html (e.g. /bank/alerts -> bank/alerts.html)
    for name in (path, f"{path}.html", "index.html"):
        file = (_frontend_dir / name).resolve()
        if file.is_relative_to(_frontend_dir) and file.is_file():
            return FileResponse(str(file))
    return JSONResponse({"message": "NextGenAML API is running.", "health": "/api/health"})
