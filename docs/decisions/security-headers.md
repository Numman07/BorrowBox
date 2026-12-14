# Security headers (correction C)

## Decision

- The **web app** (React + Vite) serves a strict
  Content-Security-Policy from its own origin. The preview
  server sets it in `apps/web/vite.config.ts` (`preview.headers`);
  production must set the same header at the host / reverse
  proxy (see `docs/deployment.md` for the template, with the
  API origin filled in).
- The **API** (NestJS) deliberately serves **no CSP**: it returns
  JSON only, never HTML, so there is nothing for a CSP to
  protect. `main.ts` keeps `contentSecurityPolicy: false` in
  Helmet and documents why. `crossOriginResourcePolicy:
'cross-origin'` stays on, so the web app on its own origin can
  embed API-served listing photos and avatars in `<img>` tags.
- **Swagger UI** (`/api/docs`) is docs-only and stays CSP-free:
  swagger-ui needs inline scripts to render, and the docs are
  not a user-facing page. Do not add a CSP to the docs route.

## The web CSP

```
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: http://localhost:3000;
connect-src 'self' http://localhost:3000;
font-src 'self';
frame-ancestors 'none';
base-uri 'self';
form-action 'self'
```

- `script-src 'self'`: the app has no inline scripts; the
  bundle comes from its own origin.
- `style-src 'unsafe-inline'`: Tailwind v4 injects a small
  inline `<style>` at runtime and some components set inline
  styles. This is the one deliberate relaxation; no inline
  `<script>` is ever allowed.
- `img-src` includes `data:` and `blob:` (image previews before
  upload use object URLs) and the API origin (listing photos and
  avatars are served from the API).
- `connect-src` includes the API origin (every `fetch` goes
  there). In production replace `http://localhost:3000` with the
  real API origin in both `img-src` and `connect-src`.
- `frame-ancestors 'none'`: the app must never be framed (no
  clickjacking surface).
- The dev server (`vite dev`, port 5173) intentionally has no
  CSP: hot-module-reload uses inline scripts and websockets that
  the strict policy would block.

## Browser compatibility

CSP Level 3 directives above are supported by every browser
released since ~2020 (Chrome 88+, Firefox 85+, Safari 15.4+,
Edge 88+). Older browsers ignore unknown directives and enforce
the ones they understand; `default-src 'self'` is the fallback
for any directive an old browser does not know.

## Alternatives considered

- CSP on the API too: rejected — an API that serves no HTML
  gains nothing from a CSP, and a wrong header could break
  legitimate API consumers.
- `style-src 'self'` without `'unsafe-inline'`: rejected —
  Tailwind v4's runtime injection breaks the layout without it.
- A `report-uri` / reporting endpoint: not built for v1; the
  policy is enforced, not report-only, and violations are not
  collected server-side.
