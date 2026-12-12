"""Share invite redemption endpoint."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ...db.session import get_db
from ...models.entities import User
from ...schemas.note import InviteRedeemRequest, InviteRedeemResponse
from ...services.note_service import redeem_invite
from .deps import get_current_user, rate_limit_guard

router = APIRouter(tags=["Invites"])


@router.post(
    "/invites/redeem",
    response_model=InviteRedeemResponse,
    dependencies=[Depends(rate_limit_guard("invite_redeem", 30, 60))],
)
def post_redeem_invite(
    payload: InviteRedeemRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return redeem_invite(db, raw_token=payload.token, user=current_user)
