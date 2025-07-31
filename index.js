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

  // // === BEGIN TEST LOOP ===
  // const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  // const rl = readline.createInterface({
  //   input: process.stdin,
  //   output: process.stdout,
  // });

  // // Maintain conversation history
  // const messages = [
  //   { role: "system", content: SYSTEM_MESSAGE },
  // ];

  // while (true) {
  //   await new Promise((resolve) => {
  //     rl.question("You: ", async (userInput) => {
  //       if (!userInput.trim()) {
  //         console.log("(empty input, exiting loop)");
  //         rl.close();
  //         process.exit(0);
  //       }
  //       try {
  //         messages.push({ role: "user", content: userInput });
  //         const completion = await openai.chat.completions.create({
  //           model: "gpt-3.5-turbo",
  //           messages: messages,
  //         });
  //         const response = completion.choices[0].message.content;
  //         console.log("AI:", response);
  //         messages.push({ role: "assistant", content: response });
  //       } catch (e) {
  //         console.error("OpenAI error:", e.message);
  //       }
  //       resolve();
  //     });
  //   });
  // }
  // // === END TEST LOOP ===
});