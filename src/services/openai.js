import WebSocket from "ws";
import { deleteFileSafe } from "../utils/file.utils.js";
import dotenv from "dotenv";
import moment from "moment-timezone";
import fs from "fs";
import { addOrder, deleteOrder, getTodayOrdersByPhone, updateOrder } from "../db/supabase.js";
import { formatPendingOrder } from "../utils/db.utils.js"
import twilio from "twilio";
import OpenAI from "openai";
import {
  convertG711ToPCMForWhisper,
  saveG711uLawAsWav,
  transcribeAudio,
} from "./whisper.js";
import { SYSTEM_MESSAGE, SYSTEM_MESSAGE_FOR_JSON } from "../utils/constants.js";
import {
  endCall,
  locationSMS,
  transferCall,
  handleFinish,
  deleteOrderCall,
  updateOrderCall
} from '../utils/functionCall.js';
// Import functionTools from functionDeclarations.js
import { functionTools } from "../utils/functionDeclarations.js";

// Load environment variables
dotenv.config();

let currentCSTTime;

const managerNumber = process.env.MANAGER_NUMBER;
const messagingServiceSid = process.env.MESSAGING_SERVICE_SID;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const twilioPhoneNumber = process.env.TWILIO_PHONE_NUMBER;
const hermitageNumber = process.env.HERMITAGE_NUMBER;
const hendersonvilleNumber = process.env.HENDERSONVILLE_NUMBER;
const hermitageLocation = process.env.HERMITAGE_LOCATION;
const hendersonvilleLocation = process.env.HENDERSONVILLE_LOCATION;

const client = twilio(accountSid, authToken);

/**
 * Sends SMS notifications to both customer and manager
 * @param {string} content - Message content for customer
 * @param {string} contentToManager - Message content for manager
 * @param {string} callerNumber - Customer's phone number
 * @param {string} managerNumber - Manager's phone number
 */
const sendingSMS = async (content, contentToManager, callerNumber, managerNumber) => {
  try {
    if (content) {
      const message = await client.messages.create({
        body: content,
        messagingServiceSid: messagingServiceSid,
        to: callerNumber,
      });
      console.log(`[SMS] Sent to customer ${callerNumber}: ${message.body}`);
    }
    if (contentToManager) {
      const messageToManager = await client.messages.create({
        body: contentToManager,
        messagingServiceSid: messagingServiceSid,
        to: managerNumber,
      });
      console.log(`[SMS] Sent to manager: ${messageToManager.body}`);
    }
  } catch (error) {
    console.error(`[SMS] Error sending messages: ${error.message}`);
  }
};

/**
 * Processes chat history and generates JSON order data
 * @param {string} chatHistory - Conversation history
 * @param {string} callerNumber - Customer's phone number
 * @returns {Promise<Object>} - Parsed order data
 */
const handleHistory = async (chatHistory, callerNumber) => {
  const currentCSTTime = moment().tz("America/Chicago").format("HH:mm:ss");
  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-3.5-turbo-1106",
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: SYSTEM_MESSAGE_FOR_JSON + "Current Time: " + currentCSTTime,
        },
        {
          role: "user",
          content: chatHistory + "Phone Number: " + callerNumber,
        },
      ],
    });
    return completion.choices[0].message.content;
  } catch (error) {
    console.error(`[OpenAI] Error processing chat history: ${error.message}`);
    throw error;
  }
};

// Initialize OpenAI client
const openai = new OpenAI({ apiKey: OPENAI_API_KEY });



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
      let chatHistory = "";
      let shouldTransferToManager = false;
      let callSid = null;
      let pendingOrders;
      let cancelStatus = false;
      currentCSTTime = moment().tz("America/Chicago").format("hh:mm A");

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
              "Current Time: " +
              currentCSTTime +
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
                text: 'Greet the user with "Hello there! Thank you for calling Tutti Da Gio, I am your friendly virtual assistant here to take your order or to answer your questions. If at any point you would like to speak with our manager, simply press 0 or say connect me to the manager. What can I do for you today?"',
              },
            ],
          },
        };

        openAiWs.send(JSON.stringify(initialConversationItem));
        openAiWs.send(JSON.stringify({ type: "response.create" }));
      };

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

      let lastOpenAIMessage = null; // Variable to store the last OpenAI message
      let userInactivityTimeout = null; // Timer to detect user inactivity
      let isWaitingForResponse = false; // Flag to track if we're waiting for user response after repeat

      // const handleUserInactivity = () => {
      //   if (openAiWs.readyState === WebSocket.CLOSED) return;

      //   // Clear existing timeout
      //   if (userInactivityTimeout) {
      //     clearTimeout(userInactivityTimeout);
      //   }

      //   // Only set new timeout if we're not already waiting for a response
      //   if (!isWaitingForResponse) {
      //     userInactivityTimeout = setTimeout(() => {
      //       if (lastOpenAIMessage) {
      //         // First timeout: Repeat the last message
      //         const message = {
      //           type: "conversation.item.create",
      //           item: {
      //             type: "message",
      //             role: "user",
      //             content: [
      //               {
      //                 type: "input_text",
      //                 text: `Tell the user again your last saying: ${lastOpenAIMessage}`,
      //               },
      //             ],
      //           },
      //         };
      //         openAiWs.send(JSON.stringify(message));
      //         openAiWs.send(JSON.stringify({ type: "response.create" }));

      //         console.log(
      //           "No user input... Repeating the last message from OpenAI"
      //         );

      //         // Set the waiting flag
      //         isWaitingForResponse = true;

      //         // Wait for 3 seconds after the message is repeated
      //         setTimeout(() => {
      //           if (isWaitingForResponse) {
      //             // If still no response after 3 seconds
      //             const endMessage = {
      //               type: "conversation.item.create",
      //               item: {
      //                 type: "message",
      //                 role: "user",
      //                 content: [
      //                   {
      //                     type: "input_text",
      //                     text: `Tell the user like this: "I haven't heard from you in a while, so I'll end our conversation now. Goodbye! Have a great day!"`,
      //                   },
      //                 ],
      //               },
      //             };
      //             openAiWs.send(JSON.stringify(endMessage));
      //             openAiWs.send(JSON.stringify({ type: "response.create" }));

      // //             console.log("Still no user input... Ending conversation");
      // //           }
      // //         }, 16000);
      // //       }
      // //     }, 8000); // Initial inactivity threshold
      // //   }
      // // };

      let botBuffer = Buffer.alloc(0);
      let pendingFunctionCalls = {};

      openAiWs.on("message", async (data) => {
        try {
          const response = JSON.parse(data);
          
          // Debug: Log all response types to see what we're receiving
          // console.log("🔍 Received response type:", response.type);
          
          // Log the full response for debugging (only for function-related events)
          // if (response.type.includes("function") || response.type.includes("tool") || response.type.includes("conversation.item")) {
          //   console.log("🔍 Full response for function-related event:", JSON.stringify(response, null, 2));
          // }
          
          // --- Function Call Detection for GPT-4o Realtime API ---
          if (response.type === "conversation.item.created" && response.item && response.item.type === "function_call") {
            const functionName = response.item.name;
            const functionCallId = response.item.id;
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
                  await locationSMS(args.content, callerNumber);
                  break;
                // case "transfer_call":
                //   console.log("🔄 Handling transfer_call");
                //   await transferCall(callSid);
                //   break;
                // case "end_call":
                //   console.log("📞 Handling end_call with reason:", args.reason);
                //   await endCall(connection);
                //   break;
                // case "handle_finish":
                //   console.log("✅ Handling handle_finish with data:", args);
                //   await handleFinish(args);
                //   break;
                // case "delete_order":
                //   console.log("🗑️ Handling delete_order");
                //   await deleteOrderCall(pendingOrders[0]);
                //   break;
                // case "update_order":
                //   console.log("🔄 Handling update_order with data:", args);
                //   await updateOrderCall(pendingOrders[0], args);
                //   break;
                default:
                  console.log("❓ Unknown function call:", response.name);
              }
            } catch (e) {
              console.log(e);
            }
          }
          
          // Alternative event types to check (in case the API uses different naming)
          // Check for tool calls (alternative to function calls)
          // if (response.type === "conversation.item.created" && response.item && response.item.type === "tool_call") {
          //   console.log("🔧 Tool call detected:", response.item);
          // }
          
          // // Check for any response that might contain function/tool arguments
          // if (response.type === "response.tool_calls" || response.type === "response.function_calls") {
          //   console.log("🔧 Tool/Function calls response detected:", response);
          // }
          
          if (response.type === "response.audio.done") {
            if (botBuffer.length !== 0) {
              const botBufferToProcess = Buffer.from(botBuffer);
              botBuffer = Buffer.alloc(0);
              try {
                saveG711uLawAsWav(
                  botBufferToProcess,
                  `${callerNumber}_temp.wav`
                );
                convertG711ToPCMForWhisper(
                  `${callerNumber}_temp.wav`,
                  `${callerNumber}_temp_pcm.wav`
                );
                const transcription = await transcribeAudio(
                  `${callerNumber}_temp_pcm.wav`
                );

                // console.log(
                //   `******OpenAI response finished with ${callerNumber}: ` + transcription
                // );
                chatHistory += "bot:" + transcription + "\n";
                lastOpenAIMessage = transcription;

                // handleUserInactivity();

                // Check if we need to transfer to manager
                if (shouldTransferToManager || transcription.toLowerCase().includes("connect you with our manager")) {
                  console.log("Initiating transfer to manager...");
                  try {
                    // Update the call with transfer TwiML using Twilio REST API
                    const twimlResponse = `<?xml version="1.0" encoding="UTF-8"?>
                      <Response>
                        <Dial callerId="${twilioPhoneNumber}">${managerNumber}</Dial>
                      </Response>`;

                    // Update the call with the transfer TwiML
                    await client.calls(callSid).update({
                      twiml: twimlResponse
                    });

                    console.log("Call transfer initiated to manager");
                  } catch (error) {
                    console.error("Error during call transfer:", error);
                  }
                  return;
                }

                if (transcription.toLowerCase().includes("text you")) {
                  console.log("The user requested for specific location...");
                  if (transcription.toLowerCase().includes("hendersonville")) {
                    sendingSMS("Location details of Hendersonville: 393 East Main Street, Hendersonville TN 37075, suite 6a", "", callerNumber)
                  }
                  if (transcription.toLowerCase().includes("hermitage")) {
                    sendingSMS("Location details of Hermitage: 5851 Old Hickory Blvd, Hermitage TN 37076", "", callerNumber)
                  }
                }
                if (transcription.toLowerCase().includes("like to cancel")) {
                  console.log("User wants to cancel the order: ", pendingOrders[0]);
                  await sendingSMS(
                    `Dear ${pendingOrders[0].name},\n You cancelled your ongoing order. We look forward to serving you in the future.\nWarm Regards.`,
                    `${pendingOrders[0].name}(Contact Number: ${callerNumber}) has cancelled the order at ${currentCSTTime}.`, callerNumber
                  );
                  cancelStatus = true;
                  deleteOrder(pendingOrders[0])
                  setTimeout(() => {
                    console.log("Closing connection...");
                    connection.close(1000, "Normal closure");
                  }, 10000);
                }
                if (transcription.toLowerCase().includes("goodbye")) {
                  console.log("Goodbye signal detected. Ending call...");
                  setTimeout(() => {
                    console.log("Closing connection...");
                    connection.close(1000, "Normal closure");
                  }, 12000);
                }
              } catch (error) {
                console.error("Error during transcription:", error);
              }
            }
          }

          if (response.type === "response.audio.delta" && response.delta) {
            const buffer = Buffer.from(response.delta, "base64");
            botBuffer = Buffer.concat([botBuffer, buffer]);

            // handleUserInactivity();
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
            isWaitingForResponse = false; // Reset the waiting flag when user speaks
            // handleUserInactivity();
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

              // if (pendingOrders?.length > 0) {
              //   const lastOrder = pendingOrders[0];
              //   const formattedLastOrder = formatPendingOrder(lastOrder);
              //   console.log(formattedLastOrder)
              //   const contextInjection = {
              //     type: "conversation.item.create",
              //     item: {
              //       type: "message",
              //       role: "user",
              //       content: [
              //         {
              //           type: "input_text",
              //           text: `Note: Here are the previous order from the caller: ${formattedLastOrder}`,
              //         },
              //       ],
              //     },
              //   };
              //   openAiWs.send(JSON.stringify(contextInjection));
              // }
              break;
            case "mark":
              if (markQueue.length > 0) {
                // handleUserInactivity();
                markQueue.shift();
              }
              break;
            case "dtmf":
              // Handle DTMF input - only '0' key press transfers to manager
              if (data.dtmf.digit === '0') {
                console.log("DTMF 0 received, transferring to manager");
                shouldTransferToManager = true;

                // First, let OpenAI say the transfer message
                const transferMessage = {
                  type: "conversation.item.create",
                  item: {
                    type: "message",
                    role: "user",
                    content: [
                      {
                        type: "input_text",
                        text: "Tell the user: 'I'll connect you with our manager now. Please hold the line.'",
                      },
                    ],
                  },
                };
                openAiWs.send(JSON.stringify(transferMessage));
                openAiWs.send(JSON.stringify({ type: "response.create" }));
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

        deleteFileSafe(`${callerNumber}_temp.wav`);
        deleteFileSafe(`${callerNumber}_temp_pcm.wav`);

        try {
          // If user connected with manager, then not handle history.
          if (shouldTransferToManager) {
            return;
          }

          const jsonResponse = await handleHistory(chatHistory, callerNumber);
          const jsonData = JSON.parse(jsonResponse);

          if (
            !cancelStatus &&
            !jsonData.hasOwnProperty("isOrdered") ||
            (jsonData.hasOwnProperty("isOrdered") &&
              jsonData.isOrdered == false) ||
            !jsonData.hasOwnProperty("name")
          ) {
            await sendingSMS(
              `Hello!\nWe noticed you didn't complete your order for missing some necessary information.\n
              To continue your order:\n
                • Call back now: ${twilioPhoneNumber}\n
                • Order online: www.tuttidagio.com
              `,
              `INCOMPLETE ORDER ALERT\n
                Phone: ${callerNumber}\n
                Reason: Call disconnected during confirmation\n
                Timestamp: ${currentCSTTime}`, callerNumber
            );
            return;
          }
          console.log("Sending SMS...");

          // Prepare SMS content
          const customerMsg = `Dear ${jsonData.name},\nWe are pleased to inform you that your order of ${jsonData.foods} has been successfully processed.\nThe total price of your order is ${jsonData.totalPrice} and your food will be prepared at ${jsonData.time} in ${jsonData.location} as requested.\n\nLocation Details:\n${jsonData.location === 'Hendersonville' ? hendersonvilleLocation : hermitageLocation}\n\nWe hope you enjoy your meal and have a wonderful experience.\nShould you have any questions or need further assistance, please don't hesitate to reach out.\nThank you for choosing us. We look forward to serving you again in the future.\nWarm Regards.`;
          const managerMsg = `${jsonData.name}(Contact Number: ${callerNumber}) ordered ${jsonData.foods}. The total price of this order is ${jsonData.totalPrice} and this will must be prepared until ${jsonData.time} in ${jsonData.location} (${jsonData.location === 'Hendersonville' ? hendersonvilleLocation : hermitageLocation}).`;

          // Determine location number
          let locationNumber = null;
          if (jsonData.location === 'Hendersonville') {
            locationNumber = hendersonvilleNumber;
          } else if (jsonData.location === 'Hermitage') {
            locationNumber = hermitageNumber;
          }

          // Send SMS to customer, manager, and location number if available
          await sendingSMS(customerMsg, managerMsg, callerNumber, managerNumber);
          if (locationNumber) {
            // Send the same message as to the manager for the location number
            await sendingSMS(null, managerMsg, locationNumber, locationNumber);
          }

          if (jsonData.isUpdate == true) {
            const orderToUpdate = pendingOrders[0];
            console.log("Order to Update: ", orderToUpdate);
            updateOrder(orderToUpdate, jsonData.name, jsonData.foods, jsonData.location, jsonData.time, jsonData.totalPrice);

          } else {
            addOrder(jsonData.name, callerNumber, jsonData.foods, jsonData.location, jsonData.time, jsonData.totalPrice);
          }

          fs.writeFileSync("output.json", JSON.stringify(jsonData, null, 2));
        } catch (error) {
          console.error("Error:", error);
        }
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