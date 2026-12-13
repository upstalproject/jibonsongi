# JibonSongi on Hugging Face Spaces (free Docker SDK) or any Docker host.
# Node >= 22.5 is required for the built-in node:sqlite module (db.js),
# so this uses node:22-alpine, not node:20.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=7860

WORKDIR /app

# Zero npm dependencies, so no npm install step. Copy only what runs.
COPY package.json server.js db.js automation.js group.js ./
COPY public ./public

# Hugging Face Spaces run containers as uid 1000; use a non-root user
# and give it a writable data dir for the local SQLite fallback.
# (Production data lives in Turso via TURSO_DATABASE_URL/TURSO_AUTH_TOKEN.)
RUN addgroup -S app && adduser -S -u 1000 -G app app \
    && mkdir -p /app/data \
    && chown -R app:app /app
USER app

EXPOSE 7860

CMD ["node", "server.js"]
