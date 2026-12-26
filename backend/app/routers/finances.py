from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import record_audit
from ..database import get_db
from ..models import Club, Transaction
from ..schemas import FundReportOut, TransactionCreate, TransactionOut, TransactionUpdate
from ..security import require_club_access, require_club_admin, vietnam_today
from ..services import compute_fund_report

router = APIRouter(prefix="/clubs/{club_id}", tags=["funds"])


def _admin_actor(admin: dict) -> str:
    return str(admin.get("username") or "admin")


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
    db.flush()
    record_audit(
        db,
        actor=_admin_actor(admin),
        role="club_admin",
        action="club_create_transaction",
        club_id=club_id,
        details=f"tx_id={tx.id}, type={tx.type}, amount={tx.amount}",
    )
    db.commit()
    db.refresh(tx)
    return tx


@router.put("/transactions/{transaction_id}", response_model=TransactionOut)
def update_transaction(
    club_id: int,
    transaction_id: int,
    payload: TransactionUpdate,
    db: Session = Depends(get_db),
    admin: dict = Depends(require_club_admin),
):
    tx = db.scalar(
        select(Transaction).where(
            Transaction.id == transaction_id,
            Transaction.club_id == club_id,
        )
    )
    if tx is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giao dịch")
    if tx.related_match_id is not None:
        raise HTTPException(
            status_code=400,
            detail=(
                "Giao dịch phạt thua được tạo tự động từ trận đấu nên không thể sửa trực tiếp. "
                "Vui lòng xóa trận đấu tương ứng nếu cần điều chỉnh."
            ),
        )

    data = payload.model_dump(exclude_unset=True, by_alias=False)
    changed: list[str] = []

    if "type" in data and data["type"] is not None:
        next_type = str(data["type"]).strip()
        if not next_type:
            raise HTTPException(status_code=400, detail="Vui lòng điền đủ thông tin giao dịch quỹ")
        if next_type != tx.type:
            tx.type = next_type
            changed.append("type")

    if "category" in data and data["category"] is not None:
        next_category = str(data["category"]).strip()
        if next_category not in ("income", "expense"):
            raise HTTPException(status_code=400, detail="Vui lòng điền đủ thông tin giao dịch quỹ")
        if next_category != tx.category:
            tx.category = next_category
            changed.append("category")

    if "amount" in data and data["amount"] is not None:
        next_amount = int(data["amount"])
        if next_amount <= 0:
            raise HTTPException(status_code=400, detail="Số tiền giao dịch phải lớn hơn 0")
        if next_amount != tx.amount:
            tx.amount = next_amount
            changed.append("amount")

    if "description" in data and data["description"] is not None:
        next_description = str(data["description"]).strip()
        if not next_description:
            raise HTTPException(status_code=400, detail="Vui lòng điền đủ thông tin giao dịch quỹ")
        if next_description != tx.description:
            tx.description = next_description
            changed.append("description")

    if "date" in data and data["date"] is not None:
        next_date = str(data["date"]).strip()
        if next_date:
            try:
                date.fromisoformat(next_date)
            except ValueError:
                raise HTTPException(status_code=400, detail="Ngày giao dịch không hợp lệ (định dạng YYYY-MM-DD)")
            if next_date != tx.date:
                tx.date = next_date
                changed.append("date")

    if changed:
        record_audit(
            db,
            actor=_admin_actor(admin),
            role="club_admin",
            action="club_update_transaction",
            club_id=club_id,
            details=f"tx_id={tx.id}, fields={','.join(changed)}",
        )
    db.commit()
    db.refresh(tx)
    return tx


@router.delete("/transactions/{transaction_id}")
def delete_transaction(
    club_id: int,
    transaction_id: int,
    db: Session = Depends(get_db),
    admin: dict = Depends(require_club_admin),
):
    tx = db.scalar(
        select(Transaction).where(
            Transaction.id == transaction_id,
            Transaction.club_id == club_id,
        )
    )
    if tx is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giao dịch")
    details = f"tx_id={tx.id}, type={tx.type}, amount={tx.amount}"
    db.delete(tx)
    record_audit(
        db,
        actor=_admin_actor(admin),
        role="club_admin",
        action="club_delete_transaction",
        club_id=club_id,
        details=details,
    )
    db.commit()
    return {"success": True, "message": "Đã xóa giao dịch"}
