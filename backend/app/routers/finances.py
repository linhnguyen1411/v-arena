from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Club, Transaction
from ..schemas import FundReportOut, TransactionCreate, TransactionOut
from ..security import require_club_access, require_club_admin, vietnam_today
from ..services import compute_fund_report

router = APIRouter(prefix="/clubs/{club_id}", tags=["funds"])


@router.get("/fund-report", response_model=FundReportOut)
def fund_report(club_id: int, request: Request, db: Session = Depends(get_db)):
    if db.get(Club, club_id) is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    require_club_access(request, club_id, db)
    return compute_fund_report(db, club_id)


@router.post("/transactions", response_model=TransactionOut, status_code=201)
def create_transaction(
    club_id: int,
    payload: TransactionCreate,
    db: Session = Depends(get_db),
    admin: dict = Depends(require_club_admin),
):
    if db.get(Club, club_id) is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    if not payload.type or payload.category not in ("income", "expense"):
        raise HTTPException(status_code=400, detail="Vui lòng điền đủ thông tin giao dịch quỹ")
    if not payload.description or not payload.description.strip():
        raise HTTPException(status_code=400, detail="Vui lòng điền đủ thông tin giao dịch quỹ")
    if not payload.amount or int(payload.amount) <= 0:
        raise HTTPException(status_code=400, detail="Số tiền giao dịch phải lớn hơn 0")

    tx = Transaction(
        club_id=club_id,
        type=payload.type,
        category=payload.category,
        amount=int(payload.amount),
        description=payload.description.strip(),
        date=payload.date or vietnam_today().isoformat(),
        recorded_by=payload.recorded_by or admin.get("username") or "Admin CLB",
    )
    db.add(tx)
    db.commit()
    db.refresh(tx)
    return tx


@router.delete("/transactions/{transaction_id}")
def delete_transaction(
    club_id: int,
    transaction_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    tx = db.scalar(
        select(Transaction).where(
            Transaction.id == transaction_id,
            Transaction.club_id == club_id,
        )
    )
    if tx is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giao dịch")
    db.delete(tx)
    db.commit()
    return {"success": True, "message": "Đã xóa giao dịch"}
