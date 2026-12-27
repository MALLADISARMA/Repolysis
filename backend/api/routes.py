from fastapi import APIRouter

from backend.models.repository import (
    AnalyzeRepositoryRequest,
    AnalyzeRepositoryResponse,
)
from backend.services.repository import repository_received_response

router = APIRouter()


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "healthy", "service": "repolays-backend"}


@router.post("/api/v1/repository/analyze", response_model=AnalyzeRepositoryResponse)
async def analyze_repository(payload: AnalyzeRepositoryRequest) -> AnalyzeRepositoryResponse:
    return repository_received_response(payload)
