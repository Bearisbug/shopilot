FROM node:26-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@11.17.0
RUN mkdir /app && chown node:node /app
COPY start.sh /start.sh
USER node
WORKDIR /app
CMD ["bash", "/start.sh"]
