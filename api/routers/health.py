"""Public health check. It gives no numbers away; bank staff use /api/bank/status."""

from fastapi import APIRouter

router = APIRouter(tags=["Health"])


@router.get("/api/health")
def health():
    return {"status": "ok"}
