FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY tsconfig.json projetos.json gitea.json ./
COPY src ./src

USER node

ENV PORTA=3000
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORTA}/saude" >/dev/null || exit 1

# node direto como PID 1 (sem npm no meio), para receber os sinais de parada.
CMD ["node", "--import", "tsx", "src/index.ts"]
