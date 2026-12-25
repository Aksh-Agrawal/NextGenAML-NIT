"""SAR drafts. A person must check and file them; nothing here is sent to anyone."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select

from api import db, security
from api.models import Report, User
from api.schemas import ReportGenerateRequest

router = APIRouter(prefix="/reports", tags=["Reports"])


def _view(row: Report) -> dict:
    return {
        "report_id": f"SAR-DRAFT-{row.id:05}", "account_id": row.account_id, "risk_score": row.risk_score,
        "report_text": row.report_text, "created_by": row.created_by, "created_at": row.created_at,
    }


@router.get("/")
def list_reports(page: int = Query(1, ge=1, le=100_000), limit: int = Query(10, ge=1, le=100)):
    """Only drafts that were really generated, newest first."""
    with db.read() as session:
        found = db.page(session, select(Report).order_by(Report.id.desc()), page, limit)
        return {**found, "items": [_view(row) for row, in found["items"]]}


@router.post("/generate")
def generate_report(req: ReportGenerateRequest, user: User = Depends(security.current_user)):
    """Draft a SAR for an account from its real scores and transactions."""
    from api.main import graph_manager, inference_engine, risk_engine

    feat = graph_manager.get_account_features(req.account_id)
    if not feat:
        raise HTTPException(status_code=404, detail="No transactions found for this account.")
    score = risk_engine.score_account(req.account_id)
    # A model that is not scoring gives 0, which would read as "no risk".
    model = "not in use" if inference_engine.description == "Rules only" else f"{score['ml_score']:.2%}"
    report_text = f"""
DRAFT - SUSPICIOUS ACTIVITY REPORT (SAR)
Not filed. A person must check it first.
========================================
Account: {req.account_id}

RISK ASSESSMENT
  Overall risk score: {score['risk_score']}/100
  Model score: {model}
  Pattern score: {score['pattern_score']:.2%}
  Unusual activity score: {score['anomaly_score']:.2%}

ACCOUNT PROFILE
  Total sent: ₹{feat['total_sent']:,.2f}
  Total received: ₹{feat['total_received']:,.2f}
  Transactions: {feat['tx_count']}
  Average time between transactions: {feat['avg_velocity_sec']:.0f} seconds

PATTERN DETECTED: {score['pattern_detected']}
STATUS: {score['status']}
""".strip()
    with db.write() as session:
        row = Report(account_id=req.account_id, risk_score=score["risk_score"], report_text=report_text,
                     created_by=user.login_id)
        session.add(row)
        session.flush()
        return _view(row)
