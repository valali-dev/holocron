FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --chmod=755 package.json ./
COPY --chmod=755 src ./src
COPY --chmod=755 public ./public
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
