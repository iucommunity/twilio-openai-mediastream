import Fastify from "fastify";
import dotenv from "dotenv";
import fastifyFormBody from "@fastify/formbody";
import fastifyWs from "@fastify/websocket";
import fastifyMultipart from "@fastify/multipart";
import { setupTwilioRoutes } from "./src/services/twilio.js";
import { setupOpenAIWebSocket} from "./src/services/openai.js";
import readline from "readline";
import OpenAI from "openai";
import { SYSTEM_MESSAGE } from "./src/utils/constants.js";

// Load environment variables from .env file
dotenv.config();

// Initialize Fastify
const fastify = Fastify({
  logger: true,
});

// Register plugins
fastify.register(fastifyFormBody);
fastify.register(fastifyWs);
fastify.register(fastifyMultipart);

// Setup Twilio routes
setupTwilioRoutes(fastify);
// Setup OpenAI WebSocket
setupOpenAIWebSocket(fastify);

// Start the server
const PORT = process.env.PORT || 5050;
fastify.listen({ port: PORT, host: "0.0.0.0" }, async (err) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log(`Server is listening on port ${PORT}`);
});