# Online Judge frontend

The React frontend provides the searchable catalog, CodeMirror editor, live verdicts, and private submission history. See [PRODUCT.md](../PRODUCT.md) for the user workflow and [DESIGN.md](../DESIGN.md) for theme, layout, and accessibility conventions.

## Setup

Run from the project root with Bun installed and the [backend API](../backend/README.md) running.

```sh
cd frontend
bun install --frozen-lockfile
bun run dev
```

Open [http://localhost:5173](http://localhost:5173). Vite forwards `/api` to the backend on port 3000. The problem catalog and public examples work anonymously. Start the [worker](../worker/README.md) to judge submitted solutions.

## Auth0 and API configuration

Use an Auth0 **Single Page Application** and the same Auth0 API audience as the backend. For local development, add the frontend origin (`http://localhost:5173` if using the URL above) to Allowed Callback URLs, Allowed Logout URLs, and Allowed Web Origins.

If the API uses per-app authorization, open the API's **Application Access** tab and grant **User-delegated Access** to the frontend application. Auth0 rejects sign-in with “Client is not authorized to access resource server” when the frontend lacks access to the requested API.

| Frontend setting | Value |
| --- | --- |
| `VITE_AUTH0_DOMAIN` | Auth0 application domain |
| `VITE_AUTH0_CLIENT_ID` | The Single Page Application's client ID |
| `VITE_AUTH0_AUDIENCE` | The API identifier that matches `AUTH0_AUDIENCE` on the backend |
| `VITE_API_BASE_URL` | Optional backend origin, with no `/api` suffix. The default uses the current origin. |

Define the settings in a local `frontend/.env`. Keep the API base URL blank to use the dev proxy.

```dotenv
VITE_AUTH0_DOMAIN=<AUTH0_TENANT_DOMAIN>
VITE_AUTH0_CLIENT_ID=<AUTH0_SPA_CLIENT_ID>
VITE_AUTH0_AUDIENCE=<AUTH0_API_IDENTIFIER>
VITE_API_BASE_URL=
```

Vite ships the `VITE_` values to browsers. Keep Auth0 client secrets, database URLs, and other private settings in the backend.

## Build and verify

```sh
bun run build
bun run preview
```

Run both commands from `frontend/`. The build type-checks and writes the bundle to `dist/`. For a deployed build, route workspace URLs such as `/problems/two-sum` to `index.html` and direct `/api` to the backend, or configure a separate API origin.

For a local verdict, make sure the configured PostgreSQL database is reachable, start Redis and Docker, and run the backend and worker. Check Docker with `docker info`. If Docker was unavailable and the submission reached a final **System error**, restore Docker and submit again.

1. Browse a problem anonymously and check its public examples.
2. Edit a draft, switch theme, and undo the edit. Try another language, then switch back to the original draft.
3. Sign in from the workspace and confirm the original problem, language, and code are restored.
4. Submit a known correct solution and a known wrong solution. Confirm that each reaches the expected verdict and stops polling. If a status check fails, retry the status check for that submission.
5. At a narrow viewport, verify that the Problem and Code buttons reveal the appropriate panels.
