# One image for every backend component; the command picks which one runs.
FROM node:22-alpine AS kubectl
ARG KUBECTL_VERSION=v1.31.4
RUN apk add --no-cache curl && \
    curl -fsSLo /kubectl "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')/kubectl" && \
    chmod +x /kubectl

FROM node:22-alpine
WORKDIR /app
COPY --from=kubectl /kubectl /usr/local/bin/kubectl
COPY package.json tsconfig.json ./
COPY packages ./packages
COPY apps/shop ./apps/shop
COPY apps/collector ./apps/collector
COPY apps/supervisor ./apps/supervisor
COPY apps/loadgen ./apps/loadgen
COPY apps/agent ./apps/agent
COPY scenarios ./scenarios
COPY scripts ./scripts
# The dashboard is deployed separately (Vercel), so it is left out of this image.
RUN node -e "const p=require('./package.json');p.workspaces=p.workspaces.filter(w=>w!=='apps/*').concat(['apps/shop','apps/collector','apps/supervisor','apps/loadgen','apps/agent']);require('fs').writeFileSync('package.json',JSON.stringify(p,null,2))" && \
    npm install --no-audit --no-fund && npm cache clean --force
ENV NODE_ENV=production
CMD ["node", "--import", "tsx", "apps/collector/src/main.ts"]
