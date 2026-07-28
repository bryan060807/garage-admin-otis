module.exports = {
  apps: [
    {
      name: "garage-admin-otis-control-plane",
      cwd: "C:\\Users\\bryan\\aibry\\projects\\garage-admin-otis",
      script: "server/src/server.js",
      interpreter: "node",
      env: {
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: "3011",
        GARAGE_UI_ORIGIN: "https://otis.aibrylabs.com"
      },
      autorestart: true,
      max_restarts: 10,
      restart_delay: 2000,
      time: true
    },
    {
      name: "garage-admin-otis-ui",
      cwd: "C:\\Users\\bryan\\aibry\\projects\\garage-admin-otis",
      script: "scripts/start-ui.cjs",
      interpreter: "node",
      env: {
        NODE_ENV: "production"
      },
      autorestart: true,
      max_restarts: 10,
      restart_delay: 2000,
      time: true
    }
  ]
};
