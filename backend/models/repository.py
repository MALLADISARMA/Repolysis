import re
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


OWNER_PATTERN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$")
REPO_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
RESERVED_OWNERS = {
    "404",
    "about",
    "apps",
    "collections",
    "contact",
    "enterprise",
    "events",
    "explore",
    "features",
    "login",
    "logout",
    "marketplace",
    "new",
    "notifications",
    "organizations",
    "orgs",
    "pricing",
    "search",
    "security",
    "session",
    "settings",
    "signup",
    "sponsors",
    "topics",
    "trending",
}


class AnalyzeRepositoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    owner: str = Field(min_length=1, max_length=39)
    repo: str = Field(min_length=1, max_length=100)
    repository_url: str = Field(min_length=1, max_length=2048)

    @field_validator("owner")
    @classmethod
    def validate_owner(cls, value: str) -> str:
        if not OWNER_PATTERN.fullmatch(value):
            raise ValueError("owner must be a valid GitHub owner name")
        if value.lower() in RESERVED_OWNERS:
            raise ValueError("owner is not a valid repository owner")
        return value

    @field_validator("repo")
    @classmethod
    def validate_repo(cls, value: str) -> str:
        if not REPO_PATTERN.fullmatch(value):
            raise ValueError("repo must be a valid GitHub repository name")
        return value

    @model_validator(mode="after")
    def validate_repository_url(self) -> "AnalyzeRepositoryRequest":
        parsed = urlparse(self.repository_url)
        if parsed.scheme != "https" or parsed.hostname != "github.com":
            raise ValueError("repository_url must be a valid HTTPS GitHub URL")
        if parsed.username or parsed.password or parsed.port:
            raise ValueError("repository_url must not contain credentials or a port")
        if parsed.query or parsed.fragment:
            raise ValueError("repository_url must not contain query parameters or fragments")

        segments = [segment for segment in parsed.path.split("/") if segment]
        if len(segments) < 2:
            raise ValueError("repository_url must identify an owner and repository")

        url_owner, url_repo = segments[0], segments[1]
        if url_owner.lower() != self.owner.lower() or url_repo != self.repo:
            raise ValueError("repository_url must match owner and repo")

        return self


class RepositoryResponse(BaseModel):
    owner: str
    repo: str
    repository_url: str


class AnalyzeRepositoryResponse(BaseModel):
    success: bool
    message: str
    repository: RepositoryResponse
    phase: int
