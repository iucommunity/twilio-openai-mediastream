import Fastify from "fastify";
import dotenv from "dotenv";
import fastifyFormBody from "@fastify/formbody";
import fastifyWs from "@fastify/websocket";
import fastifyMultipart from "@fastify/multipart";
import { setupTwilioRoutes } from "./src/services/twilio.js";
import { setupOpenAIWebSocket} from "./src/services/openai.js";
// Import the DB functions
import {
  getUserIdByPhone,
  getRestaurantsByUserId,
  getRestaurantLocationsByRestaurantId,
} from "./src/db/supabase.js";

// Example test values
const testPhone = process.env.TEST_PHONE || "+12104050222"; // Set a test phone in your .env
const testUserId = process.env.TEST_USER_ID; // Optionally set a test user id in your .env
const testRestaurantId = process.env.TEST_RESTAURANT_ID; // Optionally set a test restaurant id in your .env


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
  // Simple test logic for Supabase DB functions

  // Run tests after server starts
  (async () => {
    try {
      console.log("=== Supabase DB Test Logic ===");

      // 1. Test getUserIdByPhone
      const userId = await getUserIdByPhone(testPhone);
      console.log(`getUserIdByPhone("${testPhone}") =>`, userId);

      // 2. Test getRestaurantsByUserId
      // if (userId || testUserId) {
      //   const restaurants = await getRestaurantsByUserId(userId || testUserId);
      //   console.log(
      //     `getRestaurantsByUserId("${userId || testUserId}") =>`,
      //     restaurants
      //   );

      //   // 3. Test getRestaurantLocationsByRestaurantId
      //   if (restaurants && restaurants.length > 0) {
      //     const restaurantId =
      //       testRestaurantId || restaurants[0].id || restaurants[0].restaurant_id;
      //     const locations = await getRestaurantLocationsByRestaurantId(
      //       restaurantId
      //     );
      //     console.log(
      //       `getRestaurantLocationsByRestaurantId("${restaurantId}") =>`,
      //       locations
      //     );
      //   } else if (testRestaurantId) {
      //     const locations = await getRestaurantLocationsByRestaurantId(
      //       testRestaurantId
      //     );
      //     console.log(
      //       `getRestaurantLocationsByRestaurantId("${testRestaurantId}") =>`,
      //       locations
      //     );
      //   } else {
      //     console.log("No restaurants found to test locations.");
      //   }
      // }
      // else {
        console.log("No userId found to test getRestaurantsByUserId.");
      // }
    } catch (err) {
      console.error("Error during Supabase DB test logic:", err);
    }
  })();
});