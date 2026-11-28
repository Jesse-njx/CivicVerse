FROM node:22-slim
WORKDIR /app/apps/web
RUN corepack enable
COPY apps/web/package.json apps/web/pnpm-lock.yaml apps/web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY apps/web ./
CMD ["pnpm", "exec", "vite", "--host", "0.0.0.0", "--port", "5175", "--strictPort"]
