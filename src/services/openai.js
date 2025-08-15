import WebSocket from "ws";
import dotenv from "dotenv";
import moment from "moment-timezone";
import { addOrder, deleteOrder, getTodayOrdersByPhone, updateOrder } from "../db/supabase.js";
import { formatPendingOrder } from "../utils/db.utils.js"
import { SYSTEM_MESSAGE } from "../utils/constants.js";
import {
  endCall,
  locationSMS,
  transferCall,
  handleFinish,
  deleteOrderCall,
  updateOrderCall
} from '../utils/utils.js';
// Import functionTools from functionDeclarations.js
import { functionTools } from "../utils/functionDeclarations.js";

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

      // Initialize OpenAI WebSocket connection
      const openAiWs = new WebSocket(
        "wss://api.openai.com/v1/realtime?model=gpt-4o-realtime-preview-2025-06-03",
        {
          headers: {
            Authorization: `Bearer ${OPENAI_API_KEY}`,
            "OpenAI-Beta": "realtime=v1",
          },
        }
      );

      openAiWs.on("open", () => {
        console.log("[WebSocket] Connected to OpenAI Realtime API");
        setTimeout(initializeSession, 100);
      });

      const initializeSession = () => {
        const sessionUpdate = {
          type: "session.update",
          session: {
            turn_detection: { type: "server_vad" },
            input_audio_format: "g711_ulaw",
            output_audio_format: "g711_ulaw",
            voice: "sage",
            instructions:
              SYSTEM_MESSAGE +
              ". Please keep your responses concise and limit them to 4096 tokens.",
            modalities: ["text", "audio"],
            temperature: 1,
            tools: functionTools,
            tool_choice: "auto"
          },
        };

        openAiWs.send(JSON.stringify(sessionUpdate));
        sendInitialConversationItem();
      };

      const sendInitialConversationItem = () => {
        const initialConversationItem = {
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: 'Greet the user with "Hello there! Thank you for calling Tutti Da Gio, I am your friendly virtual assistant here to take your order or to answer your questions. If at any point you would like to speak with our manager, simply press 0 or say connect me to the manager. Could I get your name, please?"',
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
          const elapsedTime = latestMediaTimestamp - responseStartTimestampTwilio;

          if (lastAssistantItem) {
            const truncateEvent = {
              type: 'conversation.item.truncate',
              item_id: lastAssistantItem,
              content_index: 0,
              audio_end_ms: elapsedTime
            };
            openAiWs.send(JSON.stringify(truncateEvent));
          }

          connection.send(JSON.stringify({
            event: 'clear',
            streamSid: streamSid
          }));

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

          if (response.type === 'input_audio_buffer.speech_started') {
            handleSpeechStartedEvent();
          }

          // --- Function Call Detection for GPT-4o Realtime API ---
          if (response.type === "conversation.item.created" && response.item && response.item.type === "function_call") {
            const functionName = response.item.name;
            console.log("✅ Function call detected");
            console.log("🔧 Function name:", functionName);
          }

          if (response.type === "response.function_call_arguments.done") {
            // console.log("✅ RESPONSE FUNCTION CALL DONE - ID:", response.id);
            console.log("✅ RESPONSE FUNCTION CALL DONE - NAME:", response.name);
            console.log("✅ RESPONSE FUNCTION CALL DONE - ARGUMENTS:", response.arguments);

            let args = {};
            try {
              args = JSON.parse(response.arguments);
              // Handle the function call based on the function name
              switch (response.name) {
                case "location_sms":
                  console.log("📍 Handling location_sms with content:", args.content);
                  locationSMS(args.content, callerNumber);
                  break;
                case "transfer_call":
                  console.log("🔄 Handling transfer_call");
                  transferCall(callSid);
                  break;
                case "end_call":
                  console.log("📞 Handling end_call with reason:", args.reason);
                  endCall(connection);
                  break;
                case "handle_finish":
                  console.log("✅ Handling handle_finish with data:", args);
                  handleFinish(args, callerNumber);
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
                  await updateOrderCall(pendingOrders[0], args, callerNumber);
                  setTimeout(() => {
                    endCall(connection);
                  }, 7000);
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
              pendingOrders = await getTodayOrdersByPhone(callerNumber);
              sendPreviousOrderContext(pendingOrders);
              break;
            case "mark":
              if (markQueue.length > 0) {
                markQueue.shift();
              }
              break;
            case "dtmf":
              // Handle DTMF input - only '0' key press transfers to manager
              if (data.dtmf.digit === '0') {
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