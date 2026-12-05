FROM node:24-alpine
WORKDIR /app
COPY . .
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "server/zhihu-compare/src/main.ts"]
