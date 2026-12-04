# Control Center Hub — imagen de producción
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    CCC_HOME=/app \
    CCC_PORT=8443
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY ui ./ui
COPY modules ./modules
COPY settings ./settings
COPY agent ./agent
COPY client ./client
COPY connectors ./connectors
COPY scripts ./scripts
RUN mkdir -p data logs && chown -R node:node data logs modules settings
USER node
VOLUME ["/app/data", "/app/logs", "/app/modules"]
EXPOSE 8443
# Comprobación de vida a nivel TCP: no expone datos de forma anónima (RT-011).
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD node -e "require('net').connect(process.env.CCC_PORT||8443,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
