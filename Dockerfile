FROM node:22-alpine
ENV NODE_ENV=production PORT=3000 DATA_FILE=/data/entregas.json
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY extensao ./extensao
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:${PORT}/saude || exit 1
CMD ["node", "src/server.js"]
