# Repolays

**Understand. Explore. Ask.**

Repolays is a Chrome extension that helps developers get started understanding GitHub repositories without cloning them or leaving the browser.

This repository contains the extension foundation and **Phase 2: GitHub repository integration**. Repolays detects the public repository open in GitHub and presents its metadata, file tree, important project files, and selected source files in a Chrome side panel.

## What’s included

- Chrome Extension Manifest V3 with a background service worker, GitHub content script, and side panel.
- React, TypeScript, Vite, and Tailwind CSS side panel.
- Repository metadata and source browsing through the official GitHub REST API.
- Recursive Git Trees API browsing with on-demand directory requests for truncated large trees.
- Important project-file detection and source retrieval through the Contents API.
- In-memory request caching, loading/error states, network handling, and rate-limit messages.
- Chrome messaging that keeps the side panel in sync with active tabs and GitHub SPA navigation.
- Optional Phase 1 FastAPI health check and repository-receipt handshake.
- Focused frontend and backend tests.

## Technology

| Area | Stack |
| --- | --- |
| Browser extension | Chrome Manifest V3, Side Panel API, TypeScript |
| Frontend | React, Vite, Tailwind CSS |
| Backend | Python, FastAPI, Pydantic, Uvicorn |
| Tests | Vitest, pytest |

## Prerequisites

- Google Chrome 114 or newer.
- Node.js 22.12 or newer and npm.
- Python 3.12 or newer.

## Run locally

Start the backend in **PowerShell Terminal 1**:

```powershell
cd E:\repolasys
python -m pip install -r requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```
*** End of File
The backend listens at `http://127.0.0.1:8000`. It is optional for Phase 2 browsing; keep it running if you want the Phase 1 backend status and repository-receipt action.

Build the extension in **PowerShell Terminal 2**:

```powershell
cd E:\repolasys
npm install
npm run build
```

Load the extension into Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Select **Load unpacked**.
4. Choose `E:\repolasys\dist`.
5. Open a GitHub repository and click the Repolays toolbar icon to open the side panel.

After changing extension code, run `npm run build` again and click **Reload** on the Repolays card in `chrome://extensions`.

## Configuration

The extension uses `http://127.0.0.1:8000` as its development backend by default. To set a different API base URL, create `.env.local` in the project root:

```dotenv
VITE_REPOLAYS_API_URL=http://127.0.0.1:8000
```

Rebuild the extension after changing this value. For a deployed backend, update the extension's host permissions in `public/manifest.json` to allow that API host.

## API

### `GET /health`

Returns the backend service status:

```json
{
  "status": "healthy",
  "service": "repolays-backend"
}
```

### `POST /api/v1/repository/analyze` (Phase 1 handshake)

Accepts repository metadata:

```json
{
  "owner": "facebook",
  "repo": "react",
  "repository_url": "https://github.com/facebook/react"
}
```

The backend validates the repository and confirms receipt. GitHub metadata and source browsing are handled directly by the extension using GitHub's REST API. The interactive API documentation is available at `http://127.0.0.1:8000/docs` while the backend is running.

## Tests and checks

Run the frontend tests, TypeScript check, production build, and lint:

```powershell
npm test
npm run build
npm run lint
```

Run the backend tests:

```powershell
python -m pytest backend/tests -v
```

## Project layout

```text
backend/
  api/          FastAPI routes
  models/       Pydantic request and response models
  services/     Backend business logic
  tests/        API tests
src/
  components/   Repository overview, explorer, and source viewer
  extension/    Chrome background and content scripts
  services/     GitHub REST API and backend HTTP clients
  types/        API, repository, and extension message contracts
  utils/        Repository URL detection
  App.tsx       Side-panel UI
public/
  manifest.json Chrome Extension Manifest V3 configuration
```

## Repository intelligence
Phase 3 provides repository architecture summaries, entry-point/module discovery, bounded file-context retrieval, grounded Q&A references, and optional AI answers.

Phase 4 adds a commit-aware repository index, semantic search, repository chat, code explanation, evidenced import relationships, and Markdown documentation export. The backend reads public GitHub source at the current commit, filters generated/dependency/binary and unsupported files, and chunks source code with file and line metadata. SQLite stores vectors and chunk metadata in `.repolays/index.sqlite3`; unchanged Git blob SHAs reuse their stored chunks during incremental indexing. The index does not execute repository code.

OpenAI-compatible and Gemini embedding providers are configurable with `AI_PROVIDER`, provider key, and optional embedding-model settings in `.env.local` or the backend process environment. When no embedding key is configured, a deterministic local hashed-vector model keeps search and RAG available with lower semantic quality. Hosted provider keys stay only on the backend and are never bundled into extension code. Conversations are saved in browser local storage separately for each repository.

The indexer supports Python, JavaScript/TypeScript, Java/Kotlin, Go, Rust, C/C++, C#, PHP, Ruby, Swift, Scala, Vue, Svelte, SQL, and shell files. It skips files larger than 512 KB and caps an indexing job at 1,200 source files by default; set `REPOLAYS_MAX_INDEX_FILES` to adjust that cap. GitHub unauthenticated API limits can interrupt discovery, and truncated trees may be partially indexed when directory traversal reaches its safety cap. Re-index after changing embedding models. Dependency relationships are inferred from imports only when they resolve to an indexed source file, and every edge includes its source line.

Phase 4 APIs:

- `POST /api/v1/repository/index` and `GET /api/v1/repository/index/{job_id}` start indexing and report progress.
- `GET /api/v1/repository/index/{owner}/{repo}` reports stored index metadata.
- `POST /api/v1/repository/search` performs semantic code search.
- `POST /api/v1/repository/chat` performs repository-scoped RAG with bounded follow-up history.
- `POST /api/v1/repository/explain` explains indexed files or selected code.
- `POST /api/v1/repository/documentation` generates evidence-backed Markdown.
- `GET /api/v1/repository/architecture/{owner}/{repo}` lists import relationships with evidence.

For a public Chrome Web Store release, deploy the FastAPI backend to a public HTTPS host, set the provider key in that host's secret environment, and add the deployed backend origin to `host_permissions` in `public/manifest.json` before building. Do not put an AI provider key in extension files or frontend environment variables. Public access also needs backend abuse protection and usage limits to control costs.

PowerShell example:

```powershell
$env:GEMINI_API_KEY="your-gemini-api-key"
$env:AI_PROVIDER="gemini"
$env:GEMINI_MODEL="gemini-3.5-flash-lite"
# Optional semantic embeddings (omit key to use local hashed vectors):
$env:GEMINI_EMBEDDING_MODEL="gemini-embedding-2"
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```
