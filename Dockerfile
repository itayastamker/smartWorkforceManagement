FROM node:24-bookworm-slim
WORKDIR /app
COPY src/*.mjs src/*.css ./src/
COPY src/fonts ./src/fonts
ENV NODE_ENV=production ACCOUNT_PILOT_DIR=/data
EXPOSE 3014
# The server says that it is well only when its database answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node","-e","fetch('http://127.0.0.1:'+(process.env.ACCOUNT_PORT||process.env.PORT||3014)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node","--import","./src/container-init.mjs","src/account-server.mjs"]
