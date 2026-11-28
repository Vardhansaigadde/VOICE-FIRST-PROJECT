FROM node:20-alpine
WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY src ./src
COPY public ./public
ENV PORT=3000 DATA_DIR=/data NODE_ENV=production
RUN mkdir -p /data
EXPOSE 3000
CMD ["node", "server.js"]
