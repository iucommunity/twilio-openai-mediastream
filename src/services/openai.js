import WebSocket from "ws";
import dotenv from "dotenv";
import { getTodayOrdersByPhone } from "../db/supabase.js";
import { SYSTEM_MESSAGE } from "../utils/constants.js";
import {
  endCall,
  locationSMS,
  transferCall,
  handleFinish,
  deleteOrderCall,
  updateOrderCall,
  formatPendingOrder,
  getCallerName,
  recordCallCompletion,
} from "../utils/utils.js";
// Import functionTools from functionDeclarations.js
import { functionTools } from "../utils/functionDeclarations.js";

/**
 * Generates a dynamic system prompt using restaurant data
 * @param {Object} restaurantData - Complete restaurant data object
 * @returns {string} - Dynamic system prompt
 */
function generateSystemPrompt(restaurantData) {
  const { restaurant, locations, menuItems, menuCategories, customerName } =
    restaurantData;

  // Build locations section
  const locationsText = locations
    .map(
      (location) =>
        `– ${location.name || "Location"}: ${
          location.address || "Address not available"
        }${
          location.city
            ? ` (${location.city}, ${location.state}${
                location.zip_code ? ` ${location.zip_code}` : ""
              })`
            : ""
        }`
    )
    .join("\n    ");

  // Build menu items section using menu categories
  let menuText = "";

  if (menuCategories && menuCategories.length > 0) {
    // Use menu categories for organization
    const menuItemsByCategory = {};
    menuItems.forEach((item) => {
      const categoryId = item.category_id;
      if (!menuItemsByCategory[categoryId]) {
        menuItemsByCategory[categoryId] = [];
      }
      menuItemsByCategory[categoryId].push(item);
    });

    // Sort categories by display_order and build menu text
    const sortedCategories = menuCategories.sort(
      (a, b) => (a.display_order || 0) - (b.display_order || 0)
    );

    menuText = sortedCategories
      .map((category) => {
        const categoryItems = menuItemsByCategory[category.id] || [];
        if (categoryItems.length === 0) return "";

        const itemsText = categoryItems
          .map(
            (item, index) =>
              `${index + 1}. ${item.name} ($${item.price}): ${
                item.description || "No description available"
              }.`
          )
          .join("\n      ");

        return `    ${category.name}:\n      ${itemsText}`;
      })
      .filter((text) => text !== "")
      .join("\n\n  ");
  } else {
    // Fallback to organizing by item category field if no menu categories
    const menuItemsByCategory = {};
    menuItems.forEach((item) => {
      const category = item.category || "Other";
      if (!menuItemsByCategory[category]) {
        menuItemsByCategory[category] = [];
      }
      menuItemsByCategory[category].push(item);
    });

    menuText = Object.entries(menuItemsByCategory)
      .map(([category, items]) => {
        const categoryItems = items
          .map(
            (item, index) =>
              `${index + 1}. ${item.name} ($${item.price}): ${
                item.description || "No description available"
              }.`
          )
          .join("\n      ");
        return `    ${category}:\n      ${categoryItems}`;
      })
      .join("\n\n  ");
  }

  // Build customer greeting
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
    • Hours: ${restaurant.hours || "Hours not specified"}
    • Policies: ${restaurant.policies || "Standard restaurant policies apply"}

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

// Load environment variables
dotenv.config();

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

export const setupOpenAIWebSocket = (fastify) => {
  fastify.register(async (fastify) => {
    fastify.get("/media-stream", { websocket: true }, (connection, req) => {
      // WebSocket state variables
      let streamSid = null;
      let latestMediaTimestamp = 0;
      let lastAssistantItem = null;
      let markQueue = [];
      let responseStartTimestampTwilio = null;
      let callerNumber;
      let callSid = null;
      let pendingOrders;
      let restaurantData = null;
      let customerId = null;
      let callStartTime = null;

      // Helper function to record call completion
      const recordCallEnd = async (status) => {
        if (callStartTime && restaurantData && restaurantData.userId) {
          const duration = Math.floor((Date.now() - callStartTime) / 1000); // Duration in seconds
          await recordCallCompletion(
            restaurantData.userId,
            customerId,
            callerNumber,
            duration,
            status
          );
        }
      };

      // Initialize OpenAI WebSocket connection
      const openAiWs = new WebSocket(
        "wss://api.openai.com/v1/realtime?model=gpt-realtime-2025-08-28",
        {
          headers: {
            Authorization: `Bearer ${OPENAI_API_KEY}`,
            "OpenAI-Beta": "realtime=v1",
          },
        }
      );

      openAiWs.on("open", () => {
        console.log("[WebSocket] Connected to OpenAI Realtime API");
        // Don't initialize session immediately - wait for restaurant data
      });

      const initializeSession = () => {
        // Generate dynamic system prompt if restaurant data is available
        const systemPrompt = restaurantData
          ? generateSystemPrompt(restaurantData) +
            ". Please keep your responses concise and limit them to 4096 tokens."
          : SYSTEM_MESSAGE +
            ". Please keep your responses concise and limit them to 4096 tokens.";

        const sessionUpdate = {
          type: "session.update",
          session: {
            turn_detection: { type: "server_vad" },
            input_audio_format: "g711_ulaw",
            output_audio_format: "g711_ulaw",
            voice: "sage",
            instructions: systemPrompt,
            modalities: ["text", "audio"],
            temperature: 1,
            tools: functionTools,
            tool_choice: "auto",
          },
        };

        openAiWs.send(JSON.stringify(sessionUpdate));
        sendInitialConversationItem();
      };

      const sendInitialConversationItem = () => {
        // Generate dynamic greeting based on restaurant data
        const greeting = restaurantData
          ? `Greet the user with "${
              restaurantData.customerName
                ? `Hello ${
                    restaurantData.customerName
                  }! Thank you for calling ${
                    restaurantData.restaurant.name || "our restaurant"
                  }, I am your friendly virtual assistant here to take your order or to answer your questions. I see you're a returning customer!`
                : `Hello there! Thank you for calling ${
                    restaurantData.restaurant.name || "our restaurant"
                  }, I am your friendly virtual assistant here to take your order or to answer your questions. Could I get your name, please?`
            } If at any point you would like to speak with our manager, simply press 0 or say connect me to the manager."`
          : 'Greet the user with "Hello there! Thank you for calling Tutti Da Gio, I am your friendly virtual assistant here to take your order or to answer your questions. If at any point you would like to speak with our manager, simply press 0 or say connect me to the manager. Could I get your name, please?"';

        const initialConversationItem = {
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: greeting,
              },
            ],
          },
        };

        openAiWs.send(JSON.stringify(initialConversationItem));
        openAiWs.send(JSON.stringify({ type: "response.create" }));
      };

      const sendPreviousOrderContext = (pendingOrders) => {
        if (pendingOrders?.length > 0) {
          const lastOrder = pendingOrders[0];
          console.log("Previous Order:", lastOrder);

          // Format the order in a clear, structured way for the model
          const formattedOrder = formatPendingOrder(lastOrder);

          const contextInjection = {
            type: "conversation.item.create",
            item: {
              type: "message",
              role: "user",
              content: [
                {
                  type: "input_text",
                  text: `[SYSTEM CONTEXT]: The caller has a previous order from today that you can access, modify, or delete. Here are the complete order details:\n\n${formattedOrder}\n\nYou have access to these functions: delete_order() to delete this order, update_order() to modify it, or handle_finish() to complete the order. Use these functions when the caller requests changes to their existing order.`,
                },
              ],
            },
          };
          openAiWs.send(JSON.stringify(contextInjection));
        }
      };

      // Handle interruption when the caller's speech starts
      const handleSpeechStartedEvent = () => {
        if (markQueue.length > 0 && responseStartTimestampTwilio != null) {
          const elapsedTime =
            latestMediaTimestamp - responseStartTimestampTwilio;

          if (lastAssistantItem) {
            const truncateEvent = {
              type: "conversation.item.truncate",
              item_id: lastAssistantItem,
              content_index: 0,
              audio_end_ms: elapsedTime,
            };
            openAiWs.send(JSON.stringify(truncateEvent));
          }

          connection.send(
            JSON.stringify({
              event: "clear",
              streamSid: streamSid,
            })
          );

          // Reset
          markQueue = [];
          lastAssistantItem = null;
          responseStartTimestampTwilio = null;
        }
      };

      const sendMark = (connection, streamSid) => {
        if (streamSid) {
          const markEvent = {
            event: "mark",
            streamSid: streamSid,
            mark: { name: "responsePart" },
          };
          connection.send(JSON.stringify(markEvent));
          markQueue.push("responsePart");
        }
      };

      openAiWs.on("message", async (data) => {
        try {
          const response = JSON.parse(data);

          if (response.type === "response.audio.delta" && response.delta) {
            const audioDelta = {
              event: "media",
              streamSid: streamSid,
              media: {
                payload: Buffer.from(response.delta, "base64").toString(
                  "base64"
                ),
              },
            };
            connection.send(JSON.stringify(audioDelta));
            if (!responseStartTimestampTwilio) {
              responseStartTimestampTwilio = latestMediaTimestamp;
            }
            if (response.item_id) {
              lastAssistantItem = response.item_id;
            }
            sendMark(connection, streamSid);
          }

          if (response.type === "input_audio_buffer.speech_started") {
            handleSpeechStartedEvent();
          }

          // --- Function Call Detection for GPT-4o Realtime API ---
          if (
            response.type === "conversation.item.created" &&
            response.item &&
            response.item.type === "function_call"
          ) {
            const functionName = response.item.name;
            console.log("✅ Function call detected");
            console.log("🔧 Function name:", functionName);
          }

          if (response.type === "response.function_call_arguments.done") {
            // console.log("✅ RESPONSE FUNCTION CALL DONE - ID:", response.id);
            console.log(
              "✅ RESPONSE FUNCTION CALL DONE - NAME:",
              response.name
            );
            console.log(
              "✅ RESPONSE FUNCTION CALL DONE - ARGUMENTS:",
              response.arguments
            );

            let args = {};
            try {
              args = JSON.parse(response.arguments);
              // Handle the function call based on the function name
              switch (response.name) {
                case "location_sms":
                  console.log(
                    "📍 Handling location_sms with content:",
                    args.content
                  );
                  locationSMS(args.content, callerNumber);
                  break;
                case "transfer_call":
                  console.log("🔄 Handling transfer_call");
                  transferCall(callSid);
                  break;
                case "end_call":
                  console.log("📞 Handling end_call with reason:", args.reason);
                  await recordCallEnd("failed"); // No order placed
                  endCall(connection);
                  break;
                case "handle_finish":
                  console.log("✅ Handling handle_finish with data:", args);
                  if (restaurantData && restaurantData.userId && customerId) {
                    handleFinish(
                      args,
                      callerNumber,
                      restaurantData.userId,
                      customerId
                    );
                    await recordCallEnd("completed"); // Order placed successfully
                  } else {
                    console.error(
                      "[OpenAI] Cannot handle finish: restaurant data or customer ID not available"
                    );
                    await recordCallEnd("failed"); // Failed to place order
                  }
                  setTimeout(() => {
                    endCall(connection);
                  }, 7000);
                  break;
                case "delete_order":
                  console.log("🗑️ Handling delete_order");
                  await deleteOrderCall(pendingOrders[0]);
                  break;
                case "update_order":
                  console.log("🔄 Handling update_order with data:", args);
                  if (restaurantData && restaurantData.userId && customerId) {
                    await updateOrderCall(
                      pendingOrders[0],
                      args,
                      callerNumber,
                      restaurantData.userId,
                      customerId
                    );
                    await recordCallEnd("completed"); // Order updated successfully
                  } else {
                    console.error(
                      "[OpenAI] Cannot update order: restaurant data or customer ID not available"
                    );
                    await recordCallEnd("failed"); // Failed to update order
                  }
                  setTimeout(() => {
                    endCall(connection);
                  }, 7000);
                  break;
                case "get_caller_name":
                  console.log("👤 Handling get_caller_name with data:", args);
                  if (restaurantData && restaurantData.userId) {
                    try {
                      const customer = await getCallerName(
                        args.caller_name,
                        callerNumber,
                        restaurantData.userId
                      );
                      customerId = customer.id; // Store the customer ID for use in orders
                      console.log(
                        `[OpenAI] Customer record processed for: ${args.caller_name} (ID: ${customerId})`
                      );
                    } catch (error) {
                      console.error(
                        `[OpenAI] Error processing caller name: ${error.message}`
                      );
                    }
                  } else {
                    console.error(
                      "[OpenAI] Cannot process caller name: restaurant data not available"
                    );
                  }
                  break;
                default:
                  console.log("❓ Unknown function call:", response.name);
              }
            } catch (e) {
              console.log(e);
            }
          }
        } catch (error) {
          console.error(
            "Error processing OpenAI message:",
            error,
            "Raw message:",
            data
          );
        }
      });

      connection.on("message", async (message) => {
        try {
          const data = JSON.parse(message);

          switch (data.event) {
            case "media":
              latestMediaTimestamp = data.media.timestamp;

              if (openAiWs.readyState === WebSocket.OPEN) {
                const audioAppend = {
                  type: "input_audio_buffer.append",
                  audio: data.media.payload,
                };
                openAiWs.send(JSON.stringify(audioAppend));
              }
              break;
            case "start":
              streamSid = data.start.streamSid;
              callerNumber = data.start.customParameters.caller;
              callSid = data.start.callSid;
              responseStartTimestampTwilio = null;
              latestMediaTimestamp = 0;
              callStartTime = Date.now(); // Record call start time

              // Extract restaurant data from parameters
              try {
                const restaurantDataParam =
                  data.start.customParameters.restaurantData;
                if (restaurantDataParam) {
                  restaurantData = JSON.parse(restaurantDataParam);
                  console.log("[WebSocket] Restaurant data loaded:", {
                    restaurantName: restaurantData.restaurant?.name,
                    locationsCount: restaurantData.locations?.length,
                    menuItemsCount: restaurantData.menuItems?.length,
                    menuCategoriesCount: restaurantData.menuCategories?.length,
                    customerName: restaurantData.customerName,
                  });
                } else {
                  console.log(
                    "[WebSocket] No restaurant data provided, using default system prompt"
                  );
                }
              } catch (error) {
                console.error(
                  "[WebSocket] Error parsing restaurant data:",
                  error
                );
                restaurantData = null;
              }

              pendingOrders = await getTodayOrdersByPhone(callerNumber);

              // Initialize session with restaurant data
              if (openAiWs.readyState === WebSocket.OPEN) {
                setTimeout(initializeSession, 100);
              }

              sendPreviousOrderContext(pendingOrders);
              break;
            case "mark":
              if (markQueue.length > 0) {
                markQueue.shift();
              }
              break;
            case "dtmf":
              // Handle DTMF input - only '0' key press transfers to manager
              if (data.dtmf.digit === "0") {
                console.log("DTMF 0 received, transferring to manager");
                transferCall(callSid);
              }
              break;
            default:
              console.log("Received non-media event:");
              break;
          }
        } catch (error) {
          console.error("Error parsing message:", error, "Message:", message);
        }
      });

      connection.on("close", async () => {
        // Record call as failed if it ended without completion
        if (callStartTime) {
          await recordCallEnd("failed");
        }
        if (openAiWs.readyState === WebSocket.OPEN) openAiWs.close();
      });

      openAiWs.on("close", () => {
        console.log("[WebSocket] Disconnected from OpenAI Realtime API");
      });

      openAiWs.on("error", (error) => {
        console.error(`[WebSocket] Error: ${error.message}`);
      });
    });
  });
};
