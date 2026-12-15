from fastapi import APIRouter
from pydantic import BaseModel

from app.core.errors import ApiError

router = APIRouter()


class Item(BaseModel):
    n: int


@router.post("/api/echo")
def echo(item: Item) -> dict:
    return {"n": item.n}


@router.get("/api/fail")
def fail() -> dict:
    raise ApiError(409, "conflict", "故意出错")


@router.get("/api/crash")
def crash() -> dict:
    raise RuntimeError("boom")
