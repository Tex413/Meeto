# Minifies the first-party files; the minifier and the readable sources stay out of the shipped image.
FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY *.js *.html ./
COPY scripts/minify-release.js scripts/
RUN node scripts/minify-release.js

FROM node:24-slim

WORKDIR /app

# Install dependencies first (cache layer)
COPY package*.json ./
RUN npm ci --omit=dev

# Copy the minified app, the license verifier, the icon font and the legal notices
COPY --from=build /app/build-min/ ./
COPY vendor/ vendor/
COPY *.vbs .gitignore LICENSE NOTICE.md THIRD_PARTY_NOTICES.md EULA.md TERMS.md PRIVACY.md ./

# Keep the exact Debian package/version inventory with the image, alongside its /usr/share/doc licences.
RUN dpkg-query -W -f='${Package} ${Version}\n' > DOCKER_THIRD_PARTY_PACKAGES.txt \
    && test -s DOCKER_THIRD_PARTY_PACKAGES.txt

# Fail the image build if the customer-facing legal files or minified entry point are missing.
RUN test -s server.js && test -s LICENSE && test -s NOTICE.md \
    && test -s THIRD_PARTY_NOTICES.md && test -s EULA.md \
    && test -s TERMS.md && test -s PRIVACY.md \
    && test -s DOCKER_THIRD_PARTY_PACKAGES.txt \
    && test ! -e scripts/minify-release.js && test ! -e build-min

# Persistent data lives in a mounted volume
ENV DATA_DIR=/app/data
ENV NODE_ENV=production
RUN mkdir -p /app/data

EXPOSE 7432

CMD ["node", "server.js"]
