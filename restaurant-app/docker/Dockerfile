# Build Stage 1
# This build created a staging docker image
#
FROM node:24 AS build
LABEL org.opencontainers.image.authors="Torsten Compart schreibtanmich@gmail.com"
WORKDIR /app
COPY . .

RUN npm ci --ignore-scripts
# prisma.config.ts requires DATABASE_URL; generating the client does not connect, so a placeholder is enough
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" ./node_modules/.bin/prisma generate
# npm ci --ignore-scripts skips the engine download; migrate deploy needs the schema engine at runtime,
# so fetch it now (diffing against an empty schema needs no database)
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" ./node_modules/.bin/prisma migrate diff \
    --from-empty --to-schema prisma/schema.prisma --script > /dev/null
RUN npm run build

# Build Stage 2
# This build takes the production build from staging build
#
FROM node:24-slim AS production
ARG USERNAME=nonroot
ARG USER_UID=1111
ARG USER_GID=$USER_UID
WORKDIR /app
# Prisma needs OpenSSL, which the slim image does not contain
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid "${USER_GID}" "${USERNAME}" \
    && useradd --uid "${USER_UID}" --gid "${USER_GID}" -m "${USERNAME}"
USER $USERNAME
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/config/tables.json ./config/tables.json
# Migrations run inside the container before the app starts (see start.sh)
COPY --from=build /app/prisma.config.ts ./
COPY --from=build /app/prisma ./prisma
COPY --chmod=755 docker/start.sh ./start.sh
# PROD uses the database defined by DATABASE_URL, which must be passed when starting the container
ENV NODE_ENV=PROD
ENV PORT=3000
EXPOSE 3000
CMD ["./start.sh"]
