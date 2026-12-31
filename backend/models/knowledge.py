from typing import Literal

from pydantic import BaseModel, Field

from backend.models.repository import (
    AnalyzeRepositoryRequest,
    RepositoryConversationTurn,
    RepositoryQuestionReference,
)


class RepositoryIdentity(AnalyzeRepositoryRequest):
    """A validated public GitHub repository identity."""


class RepositoryIndexJobResponse(BaseModel):
    job_id: str
    repository: str
    status: Literal["queued", "running", "complete", "error"]
    progress: int = Field(ge=0, le=100)
    message: str
    commit_sha: str | None = None
    files_indexed: int = 0
    chunks_indexed: int = 0


class RepositorySearchRequest(RepositoryIdentity):
    query: str = Field(min_length=2, max_length=1000)
    limit: int = Field(default=8, ge=1, le=20)


class RepositoryCodeChunk(BaseModel):
    path: str
    start_line: int
    end_line: int
    language: str
    content: str
    score: float
    commit_sha: str


class RepositorySearchResponse(BaseModel):
    success: bool = True
    repository: str
    commit_sha: str
    results: list[RepositoryCodeChunk]
    message: str | None = None


class RepositoryChatRequest(RepositoryIdentity):
    question: str = Field(min_length=2, max_length=2_000)
    history: list[RepositoryConversationTurn] = Field(default_factory=list, max_length=8)


class RepositoryChatResponse(BaseModel):
    success: bool = True
    answer: str
    references: list[RepositoryQuestionReference]
    mode: Literal["ai", "grounded"]
    commit_sha: str
    context_chunks: int
    sufficient_evidence: bool


class CodeExplanationRequest(RepositoryIdentity):
    path: str = Field(min_length=1, max_length=2048)
    start_line: int | None = Field(default=None, ge=1)
    end_line: int | None = Field(default=None, ge=1)
    selection: str | None = Field(default=None, max_length=12_000)


class DocumentationRequest(RepositoryIdentity):
    kind: Literal["overview", "module", "api", "architecture", "setup", "workflow"]
    path: str | None = Field(default=None, max_length=2048)


class GeneratedDocumentationResponse(BaseModel):
    success: bool = True
    title: str
    markdown: str
    references: list[RepositoryQuestionReference]
    commit_sha: str
    mode: Literal["ai", "grounded"]


class ArchitectureEdge(BaseModel):
    source: str
    target: str
    kind: str
    evidence: str
    line: int
    inferred: bool = True


class ArchitectureResponse(BaseModel):
    success: bool = True
    repository: str
    commit_sha: str
    edges: list[ArchitectureEdge]
    message: str | None = None
