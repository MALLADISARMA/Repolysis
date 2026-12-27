from backend.models.repository import (
    AnalyzeRepositoryRequest,
    AnalyzeRepositoryResponse,
    RepositoryResponse,
)


def repository_received_response(
    payload: AnalyzeRepositoryRequest,
) -> AnalyzeRepositoryResponse:
    return AnalyzeRepositoryResponse(
        success=True,
        message="Repository received successfully. Repository analysis will be implemented in Phase 2.",
        repository=RepositoryResponse(
            owner=payload.owner,
            repo=payload.repo,
            repository_url=payload.repository_url,
        ),
        phase=1,
    )
