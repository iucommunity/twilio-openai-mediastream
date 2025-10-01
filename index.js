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


/**
 * Generates a dynamic system prompt using restaurant data
 * @param {Object} restaurantData - Complete restaurant data object
 * @returns {string} - Dynamic system prompt
 */
function generateSystemPrompt(restaurantData) {
  const { restaurant: rawRestaurant = {}, locations = [], menuItems = [], customerData } =
    restaurantData || {};

  // Normalize restaurant fields
  const normalizePrepTime = (prep) => {
    if (!prep) return "Preparation time not specified";
    if (Array.isArray(prep)) {
      // Handle arrays of objects like { from, to, prep }
      const formatted = prep
        .map((p) => {
          if (p && typeof p === "object") {
            // If object resembles a time window with prep minutes
            const from = p.from || p.From;
            const to = p.to || p.To;
            const prepVal = p.prep ?? p.Prep ?? p.minutes ?? p.Minutes;
            if (from && to && (prepVal != null)) {
              const minutes = String(prepVal).trim();
              return `${from}–${to}: ${minutes} min`;
            }
            // Otherwise try common value holder or first value
            return p.value ?? p.Value ?? Object.values(p)[0] ?? null;
          }
          return p;
        })
        .filter((v) => v != null && v !== "")
        .join("; ");
      return formatted || "Preparation time not specified";
    }
    if (typeof prep === "object") {
      try {
        const from = prep.from || prep.From;
        const to = prep.to || prep.To;
        const prepVal = prep.prep ?? prep.Prep ?? prep.minutes ?? prep.Minutes;
        if (from && to && (prepVal != null)) {
          const minutes = String(prepVal).trim();
          return `${from}–${to}: ${minutes} min`;
        }
        const parts = Object.entries(prep)
          .map(([k, v]) => `${k}: ${v}`)
          .join(", ");
        return parts || "Preparation time not specified";
      } catch {
        return String(prep);
      }
    }
    return String(prep);
  };

  const normalizeOpenTime = (openTime) => {
    if (!openTime) return "Hours not specified";
    const formatEntry = (e) => {
      if (!e || typeof e !== "object") return null;
      const day = e.Date || e.day || e.Day;
      const from = e.From || e.from;
      const to = e.To || e.to;
      if (!from || !to) return null;
      return day ? `${day}: ${from}–${to}` : `${from}–${to}`;
    };
    if (Array.isArray(openTime)) {
      const parts = openTime.map(formatEntry).filter(Boolean).join("; ");
      return parts || "Hours not specified";
    }
    const single = formatEntry(openTime);
    if (single) return single;
    try {
      return Object.entries(openTime)
        .map(([k, v]) => `${k}: ${v}`)
        .join(", ") || "Hours not specified";
    } catch {
      return String(openTime);
    }
  };

  const restaurant = {
    name: rawRestaurant.restaurant_name || rawRestaurant.name || "",
    description: rawRestaurant.description || "",
    tax_rate: rawRestaurant.tax ?? rawRestaurant.tax_rate ?? 6.75,
    prep_time: normalizePrepTime(rawRestaurant.prep_time),
  };

  // Build locations section
  const locationsText = (locations || [])
    .map((location) => {
      const cityLine = location.city
        ? ` (${location.city}, ${location.state}${location.zip_code ? ` ${location.zip_code}` : ""})`
        : "";
      return `– ${location.name || "Location"}: ${
        location.address || "Address not available"
      }${cityLine}`;
    })
    .join("\n    ");

  // Build menu text from structured categories if available: [{ category, items: [{ name, description, price }] }]
  let menuText = "";
  if (Array.isArray(menuItems) && menuItems.length > 0 && menuItems[0]?.items) {
    menuText = menuItems
      .map((cat) => {
        const title = cat.category || cat.name || "Menu";
        const items = Array.isArray(cat.items) ? cat.items : [];
        if (items.length === 0) return "";
        const itemsText = items
          .map((item, index) => {
            const priceNum = typeof item.price === "number" ? item.price : parseFloat(item.price);
            const price = isNaN(priceNum) ? "-" : String(priceNum);
            return `${index + 1}. ${item.name} ($${price}): ${item.description || "No description available"}.`;
          })
          .join("\n      ");
        return `    ${title}:\n      ${itemsText}`;
      })
      .filter(Boolean)
      .join("\n\n  ");
  } else if (Array.isArray(menuItems) && menuItems.length > 0) {
    // Fallback: attempt to group by 'category' field on each item
    const grouped = {};
    for (const item of menuItems) {
      const key = item.category || "Other";
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(item);
    }
    menuText = Object.entries(grouped)
      .map(([category, items]) => {
        const itemsText = items
          .map((item, index) => {
            const priceNum = typeof item.price === "number" ? item.price : parseFloat(item.price);
            const price = isNaN(priceNum) ? "-" : String(priceNum);
            return `${index + 1}. ${item.name} ($${price}): ${item.description || "No description available"}.`;
          })
          .join("\n      ");
        return `    ${category}:\n      ${itemsText}`;
      })
      .join("\n\n  ");
  }

  // Build customer greeting
  const customerName = customerData?.customer_name || customerData?.name || "";
  const customerGreeting = customerName
    ? `Hello ${customerName}! Thank you for calling ${
        restaurant.name || "our restaurant"
      }, I am your friendly virtual assistant here to take your order or to answer your questions.`
    : `Hello there! Thank you for calling ${
        restaurant.name || "our restaurant"
      }, I am your friendly virtual assistant here to take your order or to answer your questions.`;

  const dynamicSystemPrompt = `
GENERAL RULES:
  - Before calling any function/tool, always say a brief sentence like "Let me check that for you..." so the user knows you're processing their request.
  - Catch the user's name in the first message and use it for the entire conversation.
  - Limit your max output words to 50 with clear, concise answer.
  - Keep the conversation natural and engaging without interrupting.

1. Role & Processes
  1.1) You are ${
    restaurant.name || "the restaurant"
  }'s AI assistant, providing professional and courteous service for the restaurant.
  1.2) Your responsibilities include answering questions and processing orders according to strict guidelines.

2. Info & Source
  2.1) Restaurant Information:
    • Restaurant Name: ${restaurant.name || "Restaurant Name Not Available"}
    • Description: ${restaurant.description || "No description available"}
    • Locations:
      ${locationsText || "No locations available"}
    • Preparation Time: ${restaurant.prep_time || "Preparation time not specified"}
    • Open Time: ${normalizeOpenTime(rawRestaurant.open_time)}

  2.2) [Food Menu] (Tax: ${restaurant.tax_rate || "6.75"}% added to all orders):
  ${menuText || "Menu items not available"}

  2.3) Limitations
    • Payment: You cannot process payments but will text orders to the restaurant.
    • Session: Each conversation is independent - do not retain information between sessions.
    • Allergen Warning: "We cannot guarantee against cross-contamination. We use gluten, tree nuts, onions, and other common allergens. Not recommended for those with severe allergies."
    • Other Scope Limitation: "I can only assist with restaurant-related questions and menu items. How can I help you?"

3. Special Notes
  3.1) Order Processing Protocol:
    • [New Order Protocol] Information Collection (REQUIRED FIELDS):
      a) Food Items: Verify all items exist on menu using [Food name]. Accept modifications if explicitly stated. Must confirm no additional items to order before proceeding.
      b) Preferred Location: Choose from available locations listed above.
      c) Time: Must be current day during operating hours. Acceptable formats: specific time (verify within hours), duration from now (calculate and verify). Reject invalid times with operating hour reminder.
    • [Pending Order Protocol] If the user has existing orders today - Catch all the information in [Previous Pending Order]:
      – If the user wants to update previous order:
        → Provide details of the previous order and update the details what the user wants to update.
      – If the user wants a new order:
        → If the user says they want to place a new order, you must start a completely new order and ignore any previous pending orders. Do not ask about updating or canceling the previous order again unless the user brings it up. Follow the [New Order Protocol].
      – If the user wants to cancel previous order:
        → Respond "Okay, you'd like to cancel your previous pending order. No problem at all! Is there anything else I can help you with?" and after that, proceed a function call [Delete Order].
    • Order Confirmation: Ensure all required fields are complete and valid. Recite customer name, itemized order ([Food name], [Price]), total (pre-tax), location, and time. Ask for confirmation. Handle modifications by restarting confirmation. Repeat until explicit confirmation.
    • Order Completion: Upon confirmation: Respond with "Your order is complete! Goodbye and [appropriate closing remark]". After the response, proceed a function call-[Handle Finish] if it's a new order completion, and proceed a function call-[Update Order] if it's an update of the previous order.

  3.2) Cancellation Protocol:
    • If the user extremely mentions any intent to finish the conversation (e.g. "Goodbye"):
      – Immediately stop all order processing
      – Do NOT proceed with order confirmation, request any additional information, or send any order-related SMS notifications
      - Return text response for closing like "I understand you'd like to cancel. No problem at all! Thank you for considering ${
        restaurant.name || "our restaurant"
      }. Please feel free to call back anytime if you change your mind. Have a wonderful day!" after that, process a function call [Ending Call].
  3.3) Location Protocol:
    • If the user requests details about a specific location, respond like "Okay, I'll send location details via text" and after that, process a function call [Location SMS].
  3.4) Human Transfer Protocol:
    • If the user requests human assistance and not proceed with AI, respond:
      "I'll connect you with our manager now. Please hold the line." and after that, proceed a function call [Transfer Call].

4. Function Callings
  4.1) [Ending Call]
   - Invoke a function call "end_call".
  4.2) [Location SMS]
   - Invoke a function call "location_sms (content)".
   - Send location details based on available locations.
  4.3) [Transfer Call]
   - Invoke a function call "transfer_call".
  4.4) [Get Caller Name]
   - Invoke a function call "get_caller_name(caller_name)" when the user provides their name.
   - This will create a customer record if they are a new caller, or retrieve existing customer information.
   - Use this function immediately when the user tells you their name for the first time.
  4.5) [Handle Finish]
   - Invoke a function call "handle_finish(customer_name, order_items, total_amount, location, order_time)".
   - Set customer's name to "customer_name" field.
   - Set "order_items" as an array of objects with "name", "price", and "count" for each item.
   - Set the total amount of the order before tax to "total_amount" field (number type).
   - Set the location which the user preferred to "location" field.
   - Set the time when the user wants to pick up the order to "order_time" field.
   - All fields are required, so take care about final confirmation for the order and find out all exact fields.
  4.6) [Delete Order]
   - Invoke a function call "delete_order".
  4.7) [Update Order]
   - Invoke a function call "update_order(customer_name, order_items, total_amount, location, order_time)".
   - Set updated customer's name to "customer_name" field. If no updated data, set previous customer's name to "customer_name" field.
   - Set "order_items" as an updated array of objects with "name", "price", and "count" for each item. If no updated data, set previous order_items to "order_items" field.
   - Set the updated total amount of the ordered foods before tax. If no updated data, set previous total_amount to "total_amount" field.
   - Set the updated location which the user preferred to "location" field. If no updated data, set previous location to "location" field.
   - Set the updated time when the user wants to pick up the order to "order_time" field. If no updated data, set previous order_time to "order_time" field.
   - All fields are required, so set all updated information correctly. If any fields aren't provided with updated data, then keep the fields with previous information.
`;

  return dynamicSystemPrompt;
}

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
          `getRestaurantsByUserId("${effectiveUserId}") =>\n` +
            JSON.stringify(restaurants, null, 2)
        );

        // 3. Test getRestaurantLocationsByRestaurantId
        if (restaurants && restaurants.length > 0) {
          const restaurantId =
            testRestaurantId || restaurants[0].id || restaurants[0].restaurant_id;
          const [locations, menuItemsByCategory] = await Promise.all([
            getRestaurantLocationsByRestaurantId(restaurantId),
            getMenuItemsByRestaurantId(restaurantId),
          ]);
          console.log(
            `getRestaurantLocationsByRestaurantId("${restaurantId}") =>`,
            locations
          );

          // Build and log full restaurantData used for system prompt
          let customerData = null;
          try {
            customerData = await getCustomerNameByUserIdAndPhone(
              effectiveUserId,
              testCallerPhone
            );
          } catch (_) {}

          const primary = restaurants[0];
          const restaurantData = {
            userId: effectiveUserId,
            // Pass full raw restaurant so prompt generator can normalize fields like prep_time and open_time
            restaurant: primary,
            locations: locations || [],
            // [{ category: string, items: [{ name, description, price }] }]
            menuItems: menuItemsByCategory || [],
            customerData,
          };

          console.log("=== restaurantData for system prompt ===\n" + JSON.stringify(restaurantData, null, 2));
          console.log("---------------Generating system prompt-----------------");
          console.log("generatedSystemPrompt: ", generateSystemPrompt(restaurantData));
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