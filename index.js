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
  getMenuItemsByRestaurantId,
  getCustomerNameByUserIdAndPhone,
} from "./src/db/supabase.js";

// Example test values
const testPhone = process.env.TEST_PHONE || "+13614705787"; // Set a test phone in your .env
const testCallerPhone = process.env.TEST_CALLER_PHONE || "+12104050222";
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
      if (userId || testUserId) {
        const effectiveUserId = userId || testUserId;
        const restaurants = await getRestaurantsByUserId(effectiveUserId);
        console.log(
          `getRestaurantsByUserId("${effectiveUserId}") =>`,
          restaurants
        );

        // 3. Test getRestaurantLocationsByRestaurantId
        if (restaurants && restaurants.length > 0) {
          const restaurantId =
            testRestaurantId || restaurants[0].id || restaurants[0].restaurant_id;
          const [locations, categoriesWithItems] = await Promise.all([
            getRestaurantLocationsByRestaurantId(restaurantId),
            getMenuItemsByRestaurantId(restaurantId),
          ]);
          console.log(
            `getRestaurantLocationsByRestaurantId("${restaurantId}") =>`,
            locations
          );

          // Build and log full restaurantData used for system prompt
          let customerName = "";
          try {
            customerName =
              (await getCustomerNameByUserIdAndPhone(
                effectiveUserId,
                testCallerPhone
              )) || "";
          } catch (_) {}

          const primary = restaurants[0];
          const categories = categoriesWithItems?.categories || [];
          const flattenedItems = categories.flatMap((c) =>
            (c.items || []).map((item) => ({ ...item, category_id: c.id }))
          );
          const restaurantData = {
            userId: effectiveUserId,
            restaurant: {
              name: primary.restaurant_name || primary.name || "",
              description: primary.description || "",
              tax_rate: primary.tax ?? primary.tax_rate ?? 6.75,
              prep_time:
                (Array.isArray(primary.prep_time)
                  ? primary.prep_time.map((p) => p?.value || p).join(", ")
                  : primary.prep_time) || "20-30 minutes",
            },
            locations: locations || [],
            menuItems: flattenedItems,
            menuCategories: categories.map(({ items, ...rest }) => rest),
            customerName,
          };

          console.log("=== restaurantData for system prompt ===\n" + JSON.stringify(restaurantData, null, 2));
        } else if (testRestaurantId) {
          const locations = await getRestaurantLocationsByRestaurantId(
            testRestaurantId
          );
          console.log(
            `getRestaurantLocationsByRestaurantId("${testRestaurantId}") =>`,
            locations
          );
        } else {
          console.log("No restaurants found to test locations.");
        }
      }
      else {
        console.log("No userId found to test getRestaurantsByUserId.");
      }
    } catch (err) {
      console.error("Error during Supabase DB test logic:", err);
    }
  })();
});