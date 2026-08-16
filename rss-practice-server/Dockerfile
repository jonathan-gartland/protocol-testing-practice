FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY server.js instrumentation.js logger.js ./
ENV HOST=0.0.0.0
ENV PORT=8081
EXPOSE 8081
CMD ["node", "--require", "./instrumentation.js", "server.js"]
