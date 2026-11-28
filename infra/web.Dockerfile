FROM node:22-slim
WORKDIR /app/apps/web
RUN corepack enable
COPY apps/web/package.json apps/web/pnpm-lock.yaml apps/web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY apps/web ./
# Path prefix the site is served under, e.g. /~user/app/ (default: the root). Needed at build and at run time.
ARG VITE_BASE_PATH=/
ENV VITE_BASE_PATH=$VITE_BASE_PATH
RUN pnpm exec vite build
# Production build, served with the production CSP; /api is proxied to CIVICVERSE_API.
CMD ["pnpm", "exec", "vite", "preview", "--host", "0.0.0.0", "--port", "5175", "--strictPort"]
