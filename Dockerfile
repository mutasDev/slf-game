# Stage 1: build the Angular app
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx ng build

# Stage 2: the server needs only Node itself, the built app and the category list (no node_modules)
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY server.mjs ./
COPY public/kategorien.txt public/
COPY --from=build /app/dist dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:3000/ >/dev/null || exit 1
CMD ["node", "server.mjs"]
