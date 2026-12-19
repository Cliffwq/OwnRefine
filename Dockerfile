FROM node:24-bookworm-slim AS web-build
WORKDIR /app
COPY package.json ./
COPY client/ client/
COPY src/ src/
COPY selfhost/browser-tex-engine.mjs selfhost/
RUN node src/build.mjs --self-hosted

FROM node:24-bookworm-slim AS app
ENV NODE_ENV=production PROOF_BIND=0.0.0.0 PORT=8090
WORKDIR /app
RUN install -d -m 0700 -o node -g node /var/lib/ownrefine \
    && install -m 0600 -o node -g node /dev/null /var/lib/ownrefine/.volume
COPY package.json ./
COPY --from=web-build /app/dist-selfhost/ dist-selfhost/
COPY selfhost/app.mjs selfhost/data.mjs selfhost/http.mjs selfhost/
COPY drizzle/ drizzle/
EXPOSE 8090
USER node
CMD ["node", "selfhost/app.mjs"]

FROM node:24-bookworm-slim AS tex
RUN apt-get update \
    && apt-get install -y --no-install-recommends texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PROOF_TEX_BIND=0.0.0.0 PORT=8091
WORKDIR /app
COPY selfhost/tex-service.mjs selfhost/http.mjs selfhost/
USER node
CMD ["node", "selfhost/tex-service.mjs"]
