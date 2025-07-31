import { addOrder, updateOrder, deleteOrder } from '../db/supabase.js';
import twilio from 'twilio';
import dotenv from 'dotenv';

dotenv.config();

const managerNumber = process.env.MANAGER_NUMBER;
const messagingServiceSid = process.env.MESSAGING_SERVICE_SID;
const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const twilioPhoneNumber = process.env.TWILIO_PHONE_NUMBER;
const hermitageNumber = process.env.HERMITAGE_NUMBER;
const hendersonvilleNumber = process.env.HENDERSONVILLE_NUMBER;
const hermitageLocation = process.env.HERMITAGE_LOCATION;
const hendersonvilleLocation = process.env.HENDERSONVILLE_LOCATION;

const client = twilio(accountSid, authToken);

/**
 * Ends the call by closing the WebSocket connection.
 * @param {object} connection - WebSocket connection object
 */
export function endCall(connection) {
  if (connection && connection.close) {
    connection.close(1000, 'Normal closure');
  }
}

/**
 * Sends a content SMS to the user.
 * @param {string} content
 * @param {string} callerNumber - Customer's phone number
 */
export async function locationSMS(content, callerNumber) {
  console.log("Content:", content);
  console.log("Caller Number:", callerNumber);
  await client.messages.create({
    body: content,
    messagingServiceSid: messagingServiceSid,
    to: callerNumber,
  });
}

/**
 * Transfers the call to the manager using Twilio.
 * @param {string} callSid - The Twilio call SID
 */
export async function transferCall(callSid) {
  const twimlResponse = `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Dial callerId="${twilioPhoneNumber}">${managerNumber}</Dial>\n</Response>`;
  await client.calls(callSid).update({ twiml: twimlResponse });
}

/**
 * Handles order completion (new order).
 * @param {object} orderData - { name, phone, foods, location, time, totalPrice }
 */
export async function handleFinish(orderData) {
  await addOrder(orderData.name, orderData.phone, orderData.foods, orderData.location, orderData.time, orderData.totalPrice);
}

/**
 * Deletes an order.
 * @param {object} order - The order object (must include id)
 */
export async function deleteOrderCall(order) {
  await deleteOrder(order);
}

/**
 * Updates an order.
 * @param {object} oldOrder - The existing order object (must include id)
 * @param {object} newData - { name, foods, location, time, totalPrice }
 */
export async function updateOrderCall(oldOrder, newData) {
  await updateOrder(oldOrder, newData.name, newData.foods, newData.location, newData.time, newData.totalPrice);
} 