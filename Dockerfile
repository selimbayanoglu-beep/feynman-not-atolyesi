FROM node:20-alpine

WORKDIR /app
COPY dist ./dist
COPY server ./server

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data

RUN mkdir -p /data && chown -R node:node /app /data
USER node

EXPOSE 3000
CMD ["node", "server/index.js"]
