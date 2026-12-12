# Prototype only. Build in a clean context containing src/, skills/ and web/.
# Pin and verify the base-image digest in deployment. This image has no secrets.
FROM node:22.22.3-bookworm-slim
WORKDIR /app
COPY package.json ./package.json
COPY src ./src
COPY skills ./skills
COPY web/lib/deny-agent-tools.mjs ./web/lib/deny-agent-tools.mjs
COPY web/agent-worker/worker.mjs ./web/agent-worker/worker.mjs
USER 65532:65532
ENTRYPOINT ["node", "--experimental-strip-types", "--no-warnings", "/app/web/agent-worker/worker.mjs"]
