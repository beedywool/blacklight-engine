# Blacklight matchmaking server. Build the bundle first (pnpm --filter @blacklight/matchmaker build), then:
#   docker build -t blacklight-matchmaker servers/matchmaker
#   docker run --rm -p 5361:5361 blacklight-matchmaker
# With a configuration, matchmaker.json in a folder of yours, read again when it changes:
#   docker run --rm -p 5361:5361 -v ./config:/config:ro -e BLACKLIGHT_MATCHMAKER_CONFIG=/config/matchmaker.json blacklight-matchmaker
# dist/matchmaker.cjs holds the server and ws in one file, so the image needs no npm install.
FROM node:24-alpine
WORKDIR /app
COPY dist/matchmaker.cjs ./matchmaker.cjs
ENV NODE_ENV=production BLACKLIGHT_MATCHMAKER_PORT=5361
EXPOSE 5361
USER node
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:5361/health >/dev/null || exit 1
CMD ["node", "matchmaker.cjs"]
