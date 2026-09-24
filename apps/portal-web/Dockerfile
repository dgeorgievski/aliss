FROM ohif/app@sha256:3ac8bd60a19d5ce82c50a7267ef3fc99deeef0f8cdfc43346cea1ffdaf87b7ae AS viewer
FROM node:24.7.0-alpine3.22 AS build
WORKDIR /app
COPY apps/portal-web/package.json apps/portal-web/package-lock.json ./
RUN npm ci
COPY apps/portal-web/ .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.29.1-alpine3.22
COPY apps/portal-web/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=viewer /usr/share/nginx/html /usr/share/nginx/ohif
COPY apps/viewer-ohif/index.html apps/viewer-ohif/app-config.js apps/viewer-ohif/aliss.css /usr/share/nginx/ohif/
COPY apps/viewer-ohif/wrapper.html apps/viewer-ohif/wrapper.js apps/viewer-ohif/wrapper.css /usr/share/nginx/images/
EXPOSE 8080
