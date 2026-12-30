// Mongoose 9 and the MongoDB 7 driver need Node 20.19 or newer (Node 24 LTS
// recommended). Say so plainly instead of failing somewhere inside them.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 19)) {
  console.error(`[STARTUP] Node ${process.versions.node} is too old: install Node 24 LTS (at least 20.19).`);
  process.exit(1);
}

require("dotenv").config();
const mongoose = require("mongoose");
// connect-mongo 6 exports { MongoStore } (and default) from CommonJS.
const { MongoStore } = require("connect-mongo");
const { createApp } = require("./app");

mongoose
  .connect(process.env.MONGODB_URI, {
    tlsAllowInvalidCertificates: false,
    serverSelectionTimeoutMS: 5000,
  })
  .then(() => console.log("Mongo DB connected successfully"))
  .catch((err) => {
    // pm2 restarts the process; better than serving requests with no database.
    console.error("Mongo DB connection failed:", err.message);
    process.exit(1);
  });

process.on("unhandledRejection", (reason) => {
  console.error("[ERROR] unhandled rejection:", reason);
});

const app = createApp({
  sessionStore: MongoStore.create({ mongoUrl: process.env.MONGODB_URI }),
});

// Listen on localhost only: nginx is the public entrance (it proxies /api/
// to 127.0.0.1:5000), so port 5000 itself is never reachable from outside.
// Set HOST=0.0.0.0 only if something other than this machine's nginx needs it.
const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || "127.0.0.1";
app.listen(PORT, HOST, () => console.log(`Server running on ${HOST}:${PORT}`));
