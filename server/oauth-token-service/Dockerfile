FROM node:20-alpine
WORKDIR /app
COPY server.mjs package.json ./
USER node
EXPOSE 8787
CMD ["node", "server.mjs"]
