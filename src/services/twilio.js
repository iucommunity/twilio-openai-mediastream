import {
  getUserIdByPhone,
  getRestaurantsByUserId,
  getRestaurantLocationsByRestaurantId,
  getMenuItemsByRestaurantId,
  getMenuCategoriesByRestaurantId,
  getCustomerNameByUserIdAndPhone,
} from "../db/supabase.js";

/**
 * Fetches complete restaurant data for system prompt generation
 * @param {string} destinationNumber - The destination phone number (Twilio number)
 * @param {string} callerNumber - The caller's phone number
 * @returns {Promise<Object>} - Complete restaurant data object
 */
async function fetchRestaurantData(destinationNumber, callerNumber) {
  try {
    console.log(
      `[Twilio] Fetching restaurant data for destination: ${destinationNumber}`
    );

    // Step 1: Get user_id from destination number
    const userId = await getUserIdByPhone(destinationNumber);
    if (!userId) {
      throw new Error(
        `No user found for destination number: ${destinationNumber}`
      );
    }
    console.log(`[Twilio] Found user_id: ${userId}`);

    // Step 2: Get restaurant (should be only one)
    const restaurants = await getRestaurantsByUserId(userId);
    if (!restaurants || restaurants.length === 0) {
      throw new Error(`No restaurants found for user_id: ${userId}`);
    }
    if (restaurants.length > 1) {
      console.warn(
        `[Twilio] Multiple restaurants found for user_id: ${userId}, using the first one`
      );
    }
    const restaurant = restaurants[0];
    console.log(
      `[Twilio] Found restaurant: ${restaurant.name || restaurant.id}`
    );

    // Step 3: Get restaurant locations, menu items, and menu categories in parallel
    const [locations, menuItems, menuCategories] = await Promise.all([
      getRestaurantLocationsByRestaurantId(restaurant.id),
      getMenuItemsByRestaurantId(restaurant.id),
      getMenuCategoriesByRestaurantId(restaurant.id),
    ]);

    // Step 4: Get customer name if available
    const customerName = await getCustomerNameByUserIdAndPhone(
      userId,
      callerNumber
    );

    const restaurantData = {
      userId,
      restaurant,
      locations,
      menuItems,
      menuCategories,
      customerName,
      callerNumber,
      destinationNumber,
    };

    console.log(`[Twilio] Restaurant data fetched successfully:`, {
      restaurantName: restaurant.name || restaurant.id,
      locationsCount: locations.length,
      menuItemsCount: menuItems.length,
      menuCategoriesCount: menuCategories.length,
      customerName: customerName || "Not found",
    });

    return restaurantData;
  } catch (error) {
    console.error(`[Twilio] Error fetching restaurant data: ${error.message}`);
    throw error;
  }
}

/**
 * Sets up Twilio routes for handling incoming calls
 * @param {FastifyInstance} fastify - Fastify server instance
 */
export const setupTwilioRoutes = (fastify) => {
  // Route for Twilio to handle incoming calls
  fastify.all("/incoming-call", async (request, reply) => {
    try {
      const callerNumber = request.body.From;
      const destinationNumber = request.body.To;
      console.log(
        `[Twilio] Incoming call from: ${callerNumber} to: ${destinationNumber}`
      );

      // Fetch complete restaurant data for system prompt generation
      const restaurantData = await fetchRestaurantData(
        destinationNumber,
        callerNumber
      );

      // Generate TwiML response for call handling with restaurant data
      const twimlResponse = `<?xml version="1.0" encoding="UTF-8"?>
          <Response>
              <Pause length="1"/>
              <Connect>
                  <Stream url="wss://${request.headers.host}/media-stream">
                    <Parameter name="caller" value="${callerNumber}"/>
                    <Parameter name="destination" value="${destinationNumber}"/>
                    <Parameter name="restaurantData" value='${JSON.stringify(
                      restaurantData
                    ).replace(/'/g, "&apos;")}'/>
                  </Stream>
              </Connect>
          </Response>`;

      reply.type("text/xml").send(twimlResponse);
    } catch (error) {
      console.error(`[Twilio] Error handling incoming call: ${error.message}`);

      // Fallback TwiML response in case of error
      const fallbackResponse = `<?xml version="1.0" encoding="UTF-8"?>
          <Response>
              <Say>Sorry, we're experiencing technical difficulties. Please try again later.</Say>
              <Hangup/>
          </Response>`;

      reply.type("text/xml").send(fallbackResponse);
    }
  });
};
