FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm test

FROM nginx:alpine
RUN addgroup -S nonroot \
    && adduser -S nonroot -G nonroot

USER nonroot
COPY --from=build /app/out /usr/share/nginx/html
EXPOSE 80
