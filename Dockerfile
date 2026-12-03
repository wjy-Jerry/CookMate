FROM node:22-bookworm-slim
WORKDIR /opt/cookmate
COPY --chown=node:node package.json server.mjs ./
COPY --chown=node:node index.html style.css recipes.js icons.js app.js actions.js sensors.js voice.js ./
COPY --chown=node:node assets assets
COPY --chown=node:node vendor vendor
COPY --chown=node:node realtime realtime
COPY --chown=node:node benchmark benchmark
USER node
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s CMD ["node","-e","fetch('http://127.0.0.1:8080/api/config').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "server.mjs"]
