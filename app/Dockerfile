# The Agent Register team server (`register-server serve`) in a small image.
#
#   docker build -t agent-register-server .
#
# It holds no secrets and no data. The database address, the host names it answers to and the public address come
# from the environment when it starts (see compose.yaml and docs/self-hosting.md). With SQLite, the database file is
# in the volume at /data. Run as the unprivileged user "node" (user ID 1000).

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Only what the server needs to run. (tsx is one of those: bin/register-server.mjs loads the TypeScript through it.)
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:22-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4747 \
    AGENT_REGISTER_DB=/data/register.db
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# tsx takes the JSX settings from tsconfig.json; without it every page fails with "React is not defined".
COPY package.json tsconfig.json ./
COPY bin ./bin
COPY src ./src
# `register-server` on the PATH, so `docker compose exec server register-server user add "Name"` works.
RUN chmod 755 bin/register-server.mjs \
 && ln -s /app/bin/register-server.mjs /usr/local/bin/register-server \
 && mkdir -p /data \
 && chown node:node /data
VOLUME ["/data"]
USER node
EXPOSE 4747
# 200 from /healthz means the server is up and the database answers. It needs no sign-in and tells nothing about projects.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4747)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# node is the main process, so a stop signal reaches the server and it shuts down cleanly.
ENTRYPOINT ["node", "bin/register-server.mjs"]
CMD ["serve"]
