"""Behavioral profiling endpoints for account history and candidate transfers."""

from io import BytesIO
from pathlib import Path, PurePosixPath
from tempfile import NamedTemporaryFile
from threading import Lock

import pandas as pd
from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from loguru import logger

from api.config import settings
from api.schemas import (
    BehavioralProfileResponse,
    BehavioralScoreTxRequest,
    BehavioralStatsResponse,
    BehavioralStatusResponse,
    BehavioralUploadResponse,
)
from ml.behavioral_profiler import BehavioralProfiler

router = APIRouter(prefix="/behavioral", tags=["Behavioral Profiling"])
MAX_CSV_BYTES = 10 * 1024 * 1024

_lock = Lock()
_graph_frame: pd.DataFrame | None = None
_graph_profiler: BehavioralProfiler | None = None
_uploaded: BehavioralProfiler | None = None
_upload_version: tuple[Path, int] | None = None


def graph_profiler() -> BehavioralProfiler:
    """Cache profiles from the graph's own history, including newly settled transactions."""
    from api.main import graph_manager

    global _graph_frame, _graph_profiler
    with _lock:
        frame = graph_manager.get_dataframe()
        if _graph_profiler is None or frame is not _graph_frame:
            candidate = BehavioralProfiler(settings.TRANSACTION_CSV)
            normalized = candidate.normalize_dataframe(frame if frame is not None else pd.DataFrame())
            candidate.load_from_dataframe(normalized, settings.TRANSACTION_CSV.name)
            _graph_profiler = candidate
            _graph_frame = frame
        return _graph_profiler


def _get_profiler() -> BehavioralProfiler:
    global _uploaded, _upload_version
    path = settings.UPLOADED_BEHAVIORAL_CSV
    with _lock:
        try:
            modified = path.stat().st_mtime_ns
        except FileNotFoundError:
            _upload_version = None
            _uploaded = None
        else:
            version = (path, modified)
            if version != _upload_version:
                try:
                    candidate = BehavioralProfiler(path)
                    _uploaded = candidate if candidate.initialize() else None
                except (OSError, ValueError, OverflowError) as error:
                    logger.warning(f"Behavioral upload could not be loaded: {error}")
                    _uploaded = None
                _upload_version = version
            if _uploaded is not None:
                return _uploaded
    return graph_profiler()


@router.get("/status", response_model=BehavioralStatusResponse)
def dataset_status():
    return _get_profiler().get_dataset_info()


@router.get("/stats", response_model=BehavioralStatsResponse)
def profile_stats():
    return _get_profiler().get_stats()


@router.get("/profiles", response_model=list[BehavioralProfileResponse])
def profiles(
    tier: str | None = None,
    search: str | None = None,
    min_score: float = Query(0, ge=0, le=100),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    return _get_profiler().list_profiles(tier, search, min_score, limit, offset)


@router.get("/profiles/{account_id:path}", response_model=BehavioralProfileResponse, include_in_schema=False)
@router.get("/profile/{account_id:path}", response_model=BehavioralProfileResponse)
def profile_detail(account_id: str):
    result = _get_profiler().get_profile(account_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Behavioral profile not found.")
    return result


@router.post("/score_transaction")
def score_candidate_transaction(req: BehavioralScoreTxRequest):
    return _get_profiler().score_single_transaction(**req.model_dump())


@router.post("/upload", response_model=BehavioralUploadResponse, include_in_schema=False)
@router.post("/upload_csv", response_model=BehavioralUploadResponse)
def upload_csv(file: UploadFile = File(...)):
    global _uploaded, _upload_version
    filename = PurePosixPath((file.filename or "").replace("\\", "/")).name
    if not filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Select a CSV file.")
    contents = file.file.read(MAX_CSV_BYTES + 1)
    if len(contents) > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail="Choose a CSV up to 10 MB.")

    path = settings.UPLOADED_BEHAVIORAL_CSV
    candidate = BehavioralProfiler(path)
    try:
        frame = pd.read_csv(BytesIO(contents), dtype=str, keep_default_na=False)
        normalized = candidate.normalize_dataframe(frame)
        if not candidate.load_from_dataframe(normalized, filename):
            raise HTTPException(status_code=400, detail="No usable transactions found. Include a sender account, amount, and timestamp.")
    except (ValueError, TypeError, OverflowError) as error:
        raise HTTPException(status_code=400, detail="Couldn't read the transaction CSV. Check its headers and formatting.") from error

    with _lock:
        staged = None
        try:
            with NamedTemporaryFile(dir=path.parent, suffix=".tmp", delete=False) as temp:
                staged = Path(temp.name)
                temp.write(contents)
            staged.replace(path)
        except OSError as error:
            logger.error(f"Behavioral CSV could not be saved: {error}")
            raise HTTPException(status_code=500, detail="Couldn't save the behavioral CSV.") from error
        finally:
            if staged is not None:
                staged.unlink(missing_ok=True)
        _uploaded = candidate
        _upload_version = (path, path.stat().st_mtime_ns)
    return candidate.get_dataset_info()
