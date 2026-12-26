FROM node:24-bookworm-slim
WORKDIR /app
COPY src/*.mjs src/*.css ./src/
COPY src/fonts ./src/fonts
ENV NODE_ENV=production ACCOUNT_PILOT_DIR=/data
EXPOSE 3014
CMD ["node","--import","./src/container-init.mjs","src/account-server.mjs"]
