# Stage 1: Build React frontend
FROM node:22-slim AS builder
WORKDIR /app

COPY client/package*.json ./client/
RUN npm --prefix client ci

COPY client/ ./client/
RUN npm --prefix client run build

# Stage 2: Production Node.js 22 runtime + minimal LibreOffice (Word/PPT -> PDF) + CJK fonts
FROM node:22-slim AS runner
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer \
    libreoffice-impress \
    libreoffice-common \
    fonts-noto-cjk \
    fontconfig \
  && fc-cache -f \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=3001

COPY server/package*.json ./server/
RUN npm --prefix server ci --omit=dev

COPY server/ ./server/
COPY --from=builder /app/client/dist ./client/dist
COPY --from=builder /app/client/node_modules/pdfjs-dist/cmaps ./server/public/pdfjs/cmaps
COPY --from=builder /app/client/node_modules/pdfjs-dist/standard_fonts ./server/public/pdfjs/standard_fonts

EXPOSE 3001

CMD ["node", "server/src/index.js"]
