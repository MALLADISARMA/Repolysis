import asyncio
import logging
import uuid
from typing import Any

from fastapi import APIRouter, HTTPException, status

from backend.models.repository import (
    AnalyzeRepositoryRequest,
    AnalyzeRepositoryResponse,
    RepositoryQuestionRequest,
    RepositoryQuestionResponse,
)
from backend.services.repository import answer_repository_question, repository_received_response
from backend.models.knowledge import (
    ArchitectureResponse,
    CodeExplanationRequest,
    DocumentationRequest,
    GeneratedDocumentationResponse,
    RepositoryIdentity,
    RepositoryChatRequest,
    RepositoryChatResponse,
    RepositoryIndexJobResponse,
    RepositorySearchRequest,
    RepositorySearchResponse,
)
from backend.models.repository import RepositoryQuestionContext, RepositoryQuestionRequest
from backend.services.embeddings import embedding_model
from backend.services.indexing import (
    dependency_edges,
    index_repository,
    indexed_status,
    related_chunks,
    semantic_search,
)

logger = logging.getLogger(__name__)

router = APIRouter()
index_jobs: dict[str, dict[str, Any]] = {}
active_index_repositories: set[str] = set()
index_tasks: set[asyncio.Task[None]] = set()


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "healthy", "service": "repolays-backend"}


@router.post("/api/v1/repository/analyze", response_model=AnalyzeRepositoryResponse)
async def analyze_repository(payload: AnalyzeRepositoryRequest) -> AnalyzeRepositoryResponse:
    return repository_received_response(payload)


@router.post("/api/v1/repository/question", response_model=RepositoryQuestionResponse)
async def repository_question(payload: RepositoryQuestionRequest) -> RepositoryQuestionResponse:
    return await answer_repository_question(payload)


def _repo_key(owner: str, repo: str) -> str:
    return f"{owner.lower()}/{repo.lower()}"


async def _run_index_job(job_id: str, identity: Any) -> None:
    job = index_jobs[job_id]
    key = _repo_key(identity.owner, identity.repo)

    def update(**values: Any) -> None:
        job.update(values)

    try:
        result = await index_repository(identity, update)
        job.update(status="complete", progress=100, **result)
    except Exception as error:
        logger.warning("Repository indexing failed (%s)", type(error).__name__)
        message = str(error) if isinstance(error, (RuntimeError, LookupError)) else "Repository indexing failed. Check backend logs and try again."
        job.update(status="error", progress=100, message=message)
    finally:
        active_index_repositories.discard(key)


@router.post("/api/v1/repository/index", response_model=RepositoryIndexJobResponse,
             status_code=status.HTTP_202_ACCEPTED)
async def start_repository_index(payload: RepositoryIdentity) -> RepositoryIndexJobResponse:
    key = _repo_key(payload.owner, payload.repo)
    if key in active_index_repositories:
        active = next((job for job in index_jobs.values()
                       if job["repository"] == key and job["status"] in {"queued", "running"}), None)
        if active:
            return RepositoryIndexJobResponse(**active)
    if len(active_index_repositories) >= 3:
        raise HTTPException(status_code=429, detail="The backend is indexing other repositories. Try again shortly.")
    job_id = str(uuid.uuid4())
    job = {"job_id": job_id, "repository": key, "status": "queued", "progress": 0,
           "message": "Repository indexing queued.", "commit_sha": None,
           "files_indexed": 0, "chunks_indexed": 0}
    index_jobs[job_id] = job
    active_index_repositories.add(key)
    task = asyncio.create_task(_run_index_job(job_id, payload))
    index_tasks.add(task)
    task.add_done_callback(index_tasks.discard)
    return RepositoryIndexJobResponse(**job)


@router.get("/api/v1/repository/index/{job_id}", response_model=RepositoryIndexJobResponse)
async def repository_index_job(job_id: str) -> RepositoryIndexJobResponse:
    job = index_jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Index job was not found or the backend restarted.")
    return RepositoryIndexJobResponse(**job)


@router.get("/api/v1/repository/index/{owner}/{repo}")
async def repository_index_status(owner: str, repo: str) -> dict[str, Any]:
    value = indexed_status(owner, repo)
    return {"indexed": value is not None, "repository": _repo_key(owner, repo), "index": value}


@router.post("/api/v1/repository/search", response_model=RepositorySearchResponse)
async def search_repository(payload: RepositorySearchRequest) -> RepositorySearchResponse:
    try:
        commit_sha, results = await semantic_search(payload, payload.query, payload.limit)
    except LookupError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    return RepositorySearchResponse(
        repository=_repo_key(payload.owner, payload.repo), commit_sha=commit_sha, results=results,
        message="No relevant indexed code was found." if not results else None,
    )


async def _answer_from_chunks(
    owner: str, repo: str, repository_url: str, question: str,
    chunks: list[dict[str, object]], history: list[Any] | None = None,
) -> RepositoryQuestionResponse:
    contexts = [RepositoryQuestionContext(
        path=str(item["path"]), content=str(item["content"])[:12_000],
        start_line=int(item["start_line"]), end_line=int(item["end_line"]),
    ) for item in chunks[:8]]
    payload = RepositoryQuestionRequest(
        owner=owner, repo=repo, repository_url=repository_url,
        question=question, context=contexts, history=history or [],
    )
    return await answer_repository_question(payload)


@router.post("/api/v1/repository/chat", response_model=RepositoryChatResponse)
async def repository_chat(payload: RepositoryChatRequest) -> RepositoryChatResponse:
    retrieval_query = "\n".join([turn.content for turn in payload.history[-4:]] + [payload.question])
    try:
        commit_sha, results = await semantic_search(payload, retrieval_query, 8)
    except LookupError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    current_model = embedding_model()
    threshold = 0.055 if current_model == "local-hash-v1" else 0.18
    relevant = [item for item in results if float(item["score"]) >= threshold][:6]
    if not relevant:
        return RepositoryChatResponse(
            answer="I could not find enough relevant evidence in this indexed repository to answer reliably. Try asking about a specific feature, symbol, or file.",
            references=[], mode="grounded", commit_sha=commit_sha,
            context_chunks=0, sufficient_evidence=False,
        )
    answer = await _answer_from_chunks(payload.owner, payload.repo, payload.repository_url,
                                       payload.question, relevant, payload.history)
    return RepositoryChatResponse(
        answer=answer.answer, references=answer.references, mode=answer.mode,
        commit_sha=commit_sha, context_chunks=len(relevant), sufficient_evidence=True,
    )


@router.post("/api/v1/repository/explain", response_model=RepositoryChatResponse)
async def explain_repository_code(payload: CodeExplanationRequest) -> RepositoryChatResponse:
    try:
        commit_sha, chunks = related_chunks(payload, [payload.path], 20)
    except LookupError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    if payload.start_line is not None:
        chunks = [item for item in chunks if int(item["end_line"]) >= payload.start_line
                  and (payload.end_line is None or int(item["start_line"]) <= payload.end_line)]
    if payload.selection:
        selected = payload.selection.strip()
        chunks.sort(key=lambda item: 0 if selected[:120] in str(item["content"]) else 1)
    if not chunks:
        return RepositoryChatResponse(
            answer="That file or selected line range is not present in the current repository index. Re-index the repository and try again.",
            references=[], mode="grounded", commit_sha=commit_sha, context_chunks=0,
            sufficient_evidence=False,
        )
    question = (
        f"Explain the code in {payload.path} for a developer new to this repository. "
        "Describe its purpose, execution step by step, inputs and outputs, dependencies, and important behavior. "
        "Only state details supported by the source and identify uncertain inferences."
    )
    answer = await _answer_from_chunks(payload.owner, payload.repo, payload.repository_url, question, chunks[:6])
    return RepositoryChatResponse(answer=answer.answer, references=answer.references, mode=answer.mode,
                                  commit_sha=commit_sha, context_chunks=min(len(chunks), 6), sufficient_evidence=True)


@router.post("/api/v1/repository/documentation", response_model=GeneratedDocumentationResponse)
async def generate_repository_documentation(payload: DocumentationRequest) -> GeneratedDocumentationResponse:
    kind_titles = {
        "overview": "Repository overview", "module": f"Module: {payload.path or 'repository'}",
        "api": "API documentation", "architecture": "Architecture documentation",
        "setup": "Setup and installation", "workflow": "Important workflow documentation",
    }
    query = {
        "overview": "repository purpose main components and technologies",
        "module": f"module responsibilities implementation {payload.path or ''}",
        "api": "API routes endpoints request response handlers",
        "architecture": "architecture modules imports frontend backend data flow",
        "setup": "setup installation dependencies configuration commands",
        "workflow": "important execution workflow business logic request flow",
    }[payload.kind]
    try:
        commit_sha, chunks = await semantic_search(payload, f"{query} {payload.path or ''}", 12)
    except LookupError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    if payload.path:
        exact = [item for item in chunks if item["path"] == payload.path]
        if exact:
            chunks = exact + [item for item in chunks if item["path"] != payload.path]
    chunks = chunks[:8]
    answer = await _answer_from_chunks(
        payload.owner, payload.repo, payload.repository_url,
        f"Generate {kind_titles[payload.kind]} in Markdown. Use only the indexed code context. "
        "Structure it clearly, describe evidence-backed behavior, and include file and line citations. "
        "If context is insufficient, state exactly what could not be verified.", chunks,
    )
    return GeneratedDocumentationResponse(
        title=kind_titles[payload.kind], markdown=answer.answer, references=answer.references,
        commit_sha=commit_sha, mode=answer.mode,
    )


@router.get("/api/v1/repository/architecture/{owner}/{repo}", response_model=ArchitectureResponse)
async def repository_architecture(owner: str, repo: str) -> ArchitectureResponse:
    try:
        commit_sha, edges = dependency_edges(owner, repo)
    except LookupError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    return ArchitectureResponse(
        repository=_repo_key(owner, repo), commit_sha=commit_sha, edges=edges,
        message="Edges are inferred from indexed import statements and include their source line as evidence." if edges else "No resolvable internal imports were found.",
    )
