# ==========================================
# STAGE 1: Build stage
# ==========================================
FROM node:20-alpine AS builder

WORKDIR /app

# Copy dependency specifications
COPY package*.json tsconfig.json ./

# Install all dependencies (including devDependencies)
RUN npm ci

# Copy source code
COPY src/ ./src/

# Compile TypeScript to JavaScript
RUN npm run build

# ==========================================
# STAGE 2: Production runtime stage
# ==========================================
FROM node:20-alpine AS runner

WORKDIR /app

# Set production environment
ENV NODE_ENV=production

# Copy built files and package specs
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package*.json ./

# Install only production dependencies (no devDependencies)
RUN npm ci --omit=dev

# Command to execute migration CLI
ENTRYPOINT ["node", "dist/index.js"]
