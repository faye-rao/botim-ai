# Stage 1: Build the React application
FROM node:22-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

RUN npm run build

COPY nginx.conf /etc/nginx/conf.d/default.conf

CMD ["npm", "start"]
