import asyncio
from contextlib import contextmanager
import json
import logging
import os
import re
import sqlite3
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from collections.abc import Callable
from collections.abc import Iterator
from urllib.parse import quote

import httpx

from backend.models.knowledge import RepositoryIdentity
from backend.services.embeddings import cosine_similarity, embed_texts, embedding_model

logger = logging.getLogger(__name__)

MAX_INDEX_FILES = int(os.getenv("REPOLAYS_MAX_INDEX_FILES", "1200"))
MAX_FILE_BYTES = 512_000
MAX_DIRECTORY_REQUESTS = 250
CHUNK_MAX_LINES = 120
CHUNK_OVERLAP_LINES = 12
IGNORED_DIRS = {
    ".git", ".hg", ".svn", "node_modules", "vendor", "dist", "build", "target",
    "coverage", "__pycache__", ".next", ".nuxt", ".venv", "venv", "Pods",
    "DerivedData", "out", "bin", "obj", "third_party", "generated",
}
IGNORED_FILES = {
    "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "cargo.lock", "poetry.lock",
    "composer.lock", "gemfile.lock", "go.sum", "bun.lockb", "bun.lock",
}
LANGUAGES = {
    ".py": "Python", ".pyi": "Python", ".js": "JavaScript", ".jsx": "JavaScript",
    ".mjs": "JavaScript", ".cjs": "JavaScript", ".ts": "TypeScript", ".tsx": "TypeScript",
    ".java": "Java", ".kt": "Kotlin", ".kts": "Kotlin", ".go": "Go", ".rs": "Rust",
    ".c": "C", ".h": "C", ".cc": "C++", ".cpp": "C++", ".hpp": "C++",
    ".cs": "C#", ".php": "PHP", ".rb": "Ruby", ".swift": "Swift", ".scala": "Scala",
    ".vue": "Vue", ".svelte": "Svelte", ".sql": "SQL", ".sh": "Shell", ".bash": "Shell",
}
SUPPORTED_SUFFIXES = set(LANGUAGES)
SYMBOL_START = re.compile(
    r"^\s*(?:(?:export|default|public|private|protected|static|async|inline|pub|fn|func|def|class|interface|enum|struct|trait|impl|type)\b|"
    r"(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>)|"
    r"\w[\w<>:?\[\],*&\s]+\s+\w+\s*\([^;]*\)\s*(?:\{|$))"
)
IMPORT_PATTERNS = (
    re.compile(r"^\s*(?:import|export)\s+.*?\s+from\s+['\"]([^'\"]+)['\"]"),
    re.compile(r"^\s*import\s+['\"]([^'\"]+)['\"]"),
    re.compile(r"^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))"),
    re.compile(r"^\s*(?:use|mod)\s+([\w:]+)"),
    re.compile(r"^\s*(?:require\(|require_once\s*\()?['\"]([^'\"]+)['\"]"),
)


@dataclass
class Chunk:
    path: str
    blob_sha: str
    chunk_index: int
    start_line: int
    end_line: int
    language: str
    content: str


class IndexStore:
    def __init__(self) -> None:
        configured = os.getenv("REPOLAYS_INDEX_DB")
        self.path = Path(configured) if configured else Path(__file__).resolve().parents[2] / ".repolays" / "index.sqlite3"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as database:
            database.execute("PRAGMA journal_mode=WAL")
            database.execute("""CREATE TABLE IF NOT EXISTS repository_index (
                owner TEXT NOT NULL, repo TEXT NOT NULL, repository_url TEXT NOT NULL,
                commit_sha TEXT NOT NULL, embedding_model TEXT NOT NULL,
                files_indexed INTEGER NOT NULL, chunks_indexed INTEGER NOT NULL,
                indexed_at REAL NOT NULL, PRIMARY KEY(owner, repo))""")
            database.execute("""CREATE TABLE IF NOT EXISTS code_chunks (
                owner TEXT NOT NULL, repo TEXT NOT NULL, commit_sha TEXT NOT NULL,
                path TEXT NOT NULL, blob_sha TEXT NOT NULL, chunk_index INTEGER NOT NULL,
                start_line INTEGER NOT NULL, end_line INTEGER NOT NULL, language TEXT NOT NULL,
                content TEXT NOT NULL, embedding_model TEXT NOT NULL, embedding TEXT NOT NULL,
                PRIMARY KEY(owner, repo, commit_sha, path, chunk_index))""")
            database.execute("CREATE INDEX IF NOT EXISTS code_chunks_repo ON code_chunks(owner, repo, commit_sha)")

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        database = sqlite3.connect(self.path, timeout=30)
        database.row_factory = sqlite3.Row
        try:
            yield database
            database.commit()
        except Exception:
            database.rollback()
            raise
        finally:
            database.close()

    def metadata(self, owner: str, repo: str) -> sqlite3.Row | None:
        with self.connect() as database:
            return database.execute("SELECT * FROM repository_index WHERE owner=? AND repo=?", (owner.lower(), repo.lower())).fetchone()

    def file_rows(self, owner: str, repo: str) -> dict[str, list[sqlite3.Row]]:
        with self.connect() as database:
            rows = database.execute(
                "SELECT * FROM code_chunks WHERE owner=? AND repo=? ORDER BY path, chunk_index",
                (owner.lower(), repo.lower()),
            ).fetchall()
        result: dict[str, list[sqlite3.Row]] = {}
        for row in rows:
            result.setdefault(row["path"], []).append(row)
        return result

    def replace_index(
        self,
        identity: RepositoryIdentity,
        commit_sha: str,
        model: str,
        files_indexed: int,
        chunks: list[tuple[Chunk, list[float]]],
        preserved: list[sqlite3.Row],
    ) -> None:
        owner, repo = identity.owner.lower(), identity.repo.lower()
        with self.connect() as database:
            database.execute("BEGIN IMMEDIATE")
            database.execute("DELETE FROM code_chunks WHERE owner=? AND repo=?", (owner, repo))
            for row in preserved:
                database.execute(
                    """INSERT INTO code_chunks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (owner, repo, commit_sha, row["path"], row["blob_sha"], row["chunk_index"],
                     row["start_line"], row["end_line"], row["language"], row["content"], model, row["embedding"]),
                )
            for chunk, vector in chunks:
                database.execute(
                    """INSERT INTO code_chunks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (owner, repo, commit_sha, chunk.path, chunk.blob_sha, chunk.chunk_index,
                     chunk.start_line, chunk.end_line, chunk.language, chunk.content, model, json.dumps(vector)),
                )
            all_chunks = len(preserved) + len(chunks)
            database.execute(
                """INSERT INTO repository_index VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(owner, repo) DO UPDATE SET repository_url=excluded.repository_url,
                commit_sha=excluded.commit_sha, embedding_model=excluded.embedding_model,
                files_indexed=excluded.files_indexed, chunks_indexed=excluded.chunks_indexed,
                indexed_at=excluded.indexed_at""",
                (owner, repo, identity.repository_url, commit_sha, model, files_indexed, all_chunks, time.time()),
            )

    def search(self, owner: str, repo: str, model: str, vector: list[float], limit: int) -> tuple[str, list[dict[str, object]]]:
        with self.connect() as database:
            metadata = database.execute(
                "SELECT commit_sha, embedding_model FROM repository_index WHERE owner=? AND repo=?",
                (owner.lower(), repo.lower()),
            ).fetchone()
            if metadata is None:
                return "", []
            rows = database.execute(
                "SELECT * FROM code_chunks WHERE owner=? AND repo=? AND commit_sha=? AND embedding_model=?",
                (owner.lower(), repo.lower(), metadata["commit_sha"], model),
            ).fetchall()
        ranked = []
        for row in rows:
            score = cosine_similarity(vector, json.loads(row["embedding"]))
            ranked.append({
                "path": row["path"], "start_line": row["start_line"], "end_line": row["end_line"],
                "language": row["language"], "content": row["content"], "score": score,
                "commit_sha": row["commit_sha"], "blob_sha": row["blob_sha"],
            })
        ranked.sort(key=lambda item: float(item["score"]), reverse=True)
        return str(metadata["commit_sha"]), ranked[:limit]


store = IndexStore()


def chunk_source(path: str, blob_sha: str, text: str) -> list[Chunk]:
    lines = text.splitlines()
    if not lines:
        return []
    language = LANGUAGES[Path(path).suffix.lower()]
    chunks: list[Chunk] = []
    start = 0
    cursor = 1
    while start < len(lines):
        end = min(start + CHUNK_MAX_LINES, len(lines))
        if end < len(lines):
            boundary = next((index for index in range(end, max(start + 35, end - 35), -1)
                             if index < len(lines) and SYMBOL_START.match(lines[index])), None)
            if boundary is not None:
                end = boundary
        content = "\n".join(lines[start:end]).strip()
        if content:
            chunks.append(Chunk(path, blob_sha, len(chunks), start + 1, end, language, content))
        if end >= len(lines):
            break
        next_start = max(start + 1, end - CHUNK_OVERLAP_LINES)
        # Prefer a symbol boundary after the overlap window where one exists.
        boundary = next((index for index in range(next_start, min(end, next_start + 16))
                         if SYMBOL_START.match(lines[index])), None)
        start = boundary if boundary is not None else next_start
        cursor += 1
        if cursor > len(lines) + 2:
            break
    return chunks


def _included(path: str, size: int) -> bool:
    parts = Path(path).parts
    if size <= 0 or size > MAX_FILE_BYTES or Path(path).suffix.lower() not in SUPPORTED_SUFFIXES:
        return False
    if any(part.lower() in IGNORED_DIRS for part in parts):
        return False
    if Path(path).name.lower() in IGNORED_FILES or Path(path).name.endswith((".min.js", ".generated.ts")):
        return False
    if any(part.startswith((".", "generated")) and part.lower() not in {".github"} for part in parts[:-1]):
        return False
    return True


def _github_url(owner: str, repo: str, commit: str, path: str) -> str:
    encoded_path = "/".join(quote(part, safe="") for part in path.split("/"))
    return f"https://raw.githubusercontent.com/{quote(owner, safe='')}/{quote(repo, safe='')}/{quote(commit, safe='')}/{encoded_path}"


async def _json(client: httpx.AsyncClient, url: str) -> dict[str, object]:
    response = await client.get(url, headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"})
    if response.status_code == 403 and response.headers.get("x-ratelimit-remaining") == "0":
        reset = response.headers.get("x-ratelimit-reset")
        raise RuntimeError(f"GitHub API rate limit reached; reset timestamp: {reset or 'unknown'}.")
    if response.status_code == 404:
        raise RuntimeError("GitHub repository or branch was not found or is not public.")
    response.raise_for_status()
    data = response.json()
    if not isinstance(data, dict):
        raise RuntimeError("GitHub returned an invalid repository response.")
    return data


async def _repository_files(client: httpx.AsyncClient, identity: RepositoryIdentity) -> tuple[str, list[dict[str, object]]]:
    base = f"https://api.github.com/repos/{quote(identity.owner, safe='')}/{quote(identity.repo, safe='')}"
    metadata = await _json(client, base)
    branch = metadata.get("default_branch")
    if not isinstance(branch, str) or not branch:
        raise RuntimeError("This repository has no default branch to index.")
    commit = await _json(client, f"{base}/commits/{quote(branch, safe='')}")
    commit_sha = commit.get("sha")
    if not isinstance(commit_sha, str):
        raise RuntimeError("GitHub did not return a commit SHA.")
    recursive = await _json(client, f"{base}/git/trees/{quote(commit_sha, safe='')}?recursive=1")
    entries = recursive.get("tree")
    if not isinstance(entries, list):
        raise RuntimeError("GitHub did not return a repository tree.")
    if recursive.get("truncated") is True:
        # Rebuild a bounded complete list by walking directories without cloning.
        root = await _json(client, f"{base}/git/trees/{quote(commit_sha, safe='')}")
        entries = []
        queue = [item for item in root.get("tree", []) if isinstance(item, dict)]
        requests = 1
        while queue and requests < MAX_DIRECTORY_REQUESTS and len(entries) < MAX_INDEX_FILES * 4:
            item = queue.pop(0)
            if item.get("type") == "tree":
                children = await _json(client, f"{base}/git/trees/{quote(str(item.get('sha', '')), safe='')}")
                requests += 1
                for child in children.get("tree", []):
                    if isinstance(child, dict):
                        child = dict(child)
                        child["path"] = f"{item.get('path', '')}/{child.get('path', '')}".strip("/")
                        queue.append(child)
            else:
                entries.append(item)
    files = [item for item in entries if isinstance(item, dict) and item.get("type") == "blob"
             and isinstance(item.get("path"), str) and isinstance(item.get("size"), int)
             and isinstance(item.get("sha"), str) and _included(str(item["path"]), int(item["size"]))]
    files.sort(key=lambda item: str(item["path"]))
    return commit_sha, files[:MAX_INDEX_FILES]


async def _fetch_source(client: httpx.AsyncClient, owner: str, repo: str, commit: str,
                        item: dict[str, object], semaphore: asyncio.Semaphore) -> tuple[dict[str, object], str | None]:
    async with semaphore:
        path = str(item["path"])
        try:
            response = await client.get(_github_url(owner, repo, commit, path), follow_redirects=True)
            if response.status_code != 200 or len(response.content) > MAX_FILE_BYTES or b"\0" in response.content:
                return item, None
            return item, response.content.decode("utf-8", errors="strict")
        except (httpx.HTTPError, UnicodeDecodeError):
            return item, None


async def index_repository(identity: RepositoryIdentity, update: Callable[..., None]) -> dict[str, object]:
    update(status="running", progress=3, message="Checking repository and latest commit…")
    model = embedding_model()
    current = store.metadata(identity.owner, identity.repo)
    async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=8.0), follow_redirects=True) as client:
        commit_sha, files = await _repository_files(client, identity)
        if current is not None and current["commit_sha"] == commit_sha and current["embedding_model"] == model:
            return {"commit_sha": commit_sha, "files_indexed": int(current["files_indexed"]),
                    "chunks_indexed": int(current["chunks_indexed"]), "message": "Repository is already indexed at this commit."}

        old_files = store.file_rows(identity.owner, identity.repo)
        unchanged = {str(item["path"]) for item in files
                     if str(item["path"]) in old_files and old_files[str(item["path"])][0]["blob_sha"] == item["sha"]
                     and current is not None and current["embedding_model"] == model}
        preserved = [row for path in unchanged for row in old_files[path]]
        changed = [item for item in files if str(item["path"]) not in unchanged]
        update(progress=12, message=f"Reading {len(changed)} changed source files ({len(unchanged)} reused)…")
        semaphore = asyncio.Semaphore(8)
        fetched = await asyncio.gather(*[
            _fetch_source(client, identity.owner, identity.repo, commit_sha, item, semaphore)
            for item in changed
        ])

    new_chunks: list[Chunk] = []
    for item, text in fetched:
        if text is not None:
            new_chunks.extend(chunk_source(str(item["path"]), str(item["sha"]), text))
    if not new_chunks and not preserved:
        raise RuntimeError("No supported readable source files were found in this repository.")
    update(progress=65, message=f"Creating embeddings for {len(new_chunks)} source chunks…")
    embedded: list[tuple[Chunk, list[float]]] = []
    for offset in range(0, len(new_chunks), 32):
        batch = new_chunks[offset:offset + 32]
        _, vectors = await embed_texts([f"{chunk.language} {chunk.path}\n{chunk.content}" for chunk in batch])
        embedded.extend(zip(batch, vectors, strict=True))
        update(progress=min(94, 65 + int(29 * (offset + len(batch)) / max(len(new_chunks), 1))),
               message=f"Embedded {min(offset + len(batch), len(new_chunks))} of {len(new_chunks)} changed chunks…")

    indexed_paths = unchanged | {str(item["path"]) for item, text in fetched if text is not None}
    store.replace_index(identity, commit_sha, model, len(indexed_paths), embedded, preserved)
    return {"commit_sha": commit_sha, "files_indexed": len(indexed_paths),
            "chunks_indexed": len(preserved) + len(embedded), "message": "Repository indexing completed."}


async def semantic_search(identity: RepositoryIdentity, query: str, limit: int = 8) -> tuple[str, list[dict[str, object]]]:
    model, vectors = await embed_texts(
        [f"task: search query | query: {query}"], task_type="RETRIEVAL_QUERY",
    )
    metadata = store.metadata(identity.owner, identity.repo)
    if metadata is None:
        raise LookupError("This repository has not been indexed yet. Start indexing, then retry.")
    if metadata["embedding_model"] != model:
        raise RuntimeError("The configured embedding model changed. Re-index this repository before searching.")
    commit_sha, results = store.search(identity.owner, identity.repo, model, vectors[0], limit)
    if not commit_sha:
        raise LookupError("This repository has not been indexed yet. Start indexing, then retry.")
    return commit_sha, results


def related_chunks(identity: RepositoryIdentity, paths: list[str], limit: int = 8) -> tuple[str, list[dict[str, object]]]:
    metadata = store.metadata(identity.owner, identity.repo)
    if metadata is None:
        raise LookupError("This repository has not been indexed yet. Start indexing, then retry.")
    with store.connect() as database:
        rows = database.execute(
            "SELECT * FROM code_chunks WHERE owner=? AND repo=? AND commit_sha=? AND path IN (%s) ORDER BY path, chunk_index LIMIT ?" % ",".join("?" for _ in paths),
            (identity.owner.lower(), identity.repo.lower(), metadata["commit_sha"], *paths, limit),
        ).fetchall() if paths else []
    return str(metadata["commit_sha"]), [
        {"path": row["path"], "start_line": row["start_line"], "end_line": row["end_line"],
         "language": row["language"], "content": row["content"], "score": 1.0, "commit_sha": row["commit_sha"]}
        for row in rows
    ]


def indexed_status(owner: str, repo: str) -> dict[str, object] | None:
    row = store.metadata(owner, repo)
    if row is None:
        return None
    return {"commit_sha": row["commit_sha"], "files_indexed": row["files_indexed"],
            "chunks_indexed": row["chunks_indexed"], "indexed_at": row["indexed_at"],
            "embedding_model": row["embedding_model"]}


def dependency_edges(owner: str, repo: str) -> tuple[str, list[dict[str, object]]]:
    metadata = store.metadata(owner, repo)
    if metadata is None:
        raise LookupError("This repository has not been indexed yet. Start indexing, then retry.")
    with store.connect() as database:
        rows = database.execute(
            "SELECT path, content, start_line FROM code_chunks WHERE owner=? AND repo=? AND commit_sha=? ORDER BY path, chunk_index",
            (owner.lower(), repo.lower(), metadata["commit_sha"]),
        ).fetchall()
    source_paths = {str(row["path"]) for row in rows}
    edges: dict[tuple[str, str], dict[str, object]] = {}
    for row in rows:
        path = str(row["path"])
        base = Path(path)
        for offset, line in enumerate(str(row["content"]).splitlines()):
            for pattern in IMPORT_PATTERNS:
                match = pattern.search(line)
                if not match:
                    continue
                raw = next((value for value in match.groups() if value), "")
                if not raw or raw.startswith(("http:", "https:")) or raw.startswith("@"): 
                    continue
                candidate = (base.parent / raw).as_posix() if raw.startswith(".") else raw.replace(".", "/")
                candidate = re.sub(r"\.(js|jsx|ts|tsx|py|go|rs|java|kt)$", "", candidate)
                candidates = [candidate]
                if base.suffix.lower() == ".py" and not raw.startswith("."):
                    candidates.append((base.parent / candidate).as_posix())
                matches = [item for item in source_paths if any(
                    item == target or item.startswith(f"{target}/")
                    or item.removesuffix(Path(item).suffix) == target
                    or item.removesuffix(Path(item).suffix) == f"{target}/index"
                    for target in candidates
                )]
                for target in matches[:3]:
                    if target == path:
                        continue
                    edges[(path, target)] = {"source": path, "target": target,
                        "kind": "import", "evidence": line.strip()[:300],
                        "line": int(row["start_line"]) + offset, "inferred": True}
                break
    return str(metadata["commit_sha"]), list(edges.values())[:500]
