FROM node:22-slim
WORKDIR /app
COPY . .
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/mediqueue.sqlite COOKIE_SECURE=true
VOLUME /data
EXPOSE 3000
CMD ["node", "server/index.js"]
