"""Everything under /api/bank. The access check in api/security.py admits bank admins only."""

from fastapi import APIRouter

from api.routers import (
    accounts, alerts, analytics, behavioral, explain, graph, model_info, patterns,
    predictions, reports, simulator, timeline, upload,
)

router = APIRouter(prefix="/api/bank")
for module in (accounts, alerts, analytics, behavioral, explain, graph, model_info, patterns,
               predictions, reports, simulator, timeline, upload):
    router.include_router(module.router)


@router.get("/status", tags=["Health"])
def status():
    from api.main import graph_manager, inference_engine

    stats = graph_manager.get_stats()
    return {
        "graph_loaded": graph_manager.G.number_of_nodes() > 0,
        "model_loaded": inference_engine.is_loaded,
        "total_accounts": stats["total_accounts"],
        "total_transactions": stats["total_transactions"],
    }


# Read-only: staff see voice checks and results, and never record, play or decide them.
def _voice():
    from api.main import voice_auth_service
    return voice_auth_service


@router.get("/voice/pending", tags=["Voice"])
def voice_checks():
    return _voice().list_pending()


@router.get("/voice/stats", tags=["Voice"])
def voice_stats():
    return _voice().stats()


@router.get("/voice/enrollments", tags=["Voice"])
def voice_enrollments():
    matcher = _voice().matcher
    return {"problem": matcher.problem(), "accounts": matcher.list_enrolled()}
