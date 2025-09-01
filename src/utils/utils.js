import { addOrder, updateOrder, deleteOrder } from '../db/supabase.js';
import twilio from 'twilio';
import dotenv from 'dotenv';

dotenv.config();

const managerNumber = process.env.MANAGER_NUMBER;
const messagingServiceSid = process.env.MESSAGING_SERVICE_SID;
const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const twilioPhoneNumber = process.env.TWILIO_PHONE_NUMBER;

const client = twilio(accountSid, authToken);

/**
 * Ends the call by closing the WebSocket connection.
 * @param {object} connection - WebSocket connection object
 */
export function endCall(connection) {
  if (connection && connection.close) {
    setTimeout(() => {
      connection.close(1000, 'Normal closure');
    }, 7000);
  }
}

/**
 * Sends a content SMS to the user.
 * @param {string} content
 * @param {string} callerNumber - Customer's phone number
 */
export async function locationSMS(content, callerNumber) {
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
 * @param {object} orderData - { name, foods, location, time, totalPrice }
 */
export async function handleFinish(orderData, callerNumber) {
  const user_message = `
    Thank you, ${orderData.name}, for your order!
    Order Details:
    - Items: ${orderData.food}
    - Price: ${orderData.price}
    - Location: ${orderData.location}
    - Time: ${orderData.time}
    We appreciate your business and look forward to serving you. If you have any questions, please reply to this message.`

  const manager_message = `
      New order: ${orderData.name} ordered ${orderData.food} (${orderData.price}) at ${orderData.location} for ${orderData.time}.`

  await client.messages.create({
    body: user_message,
    messagingServiceSid: messagingServiceSid,
    to: callerNumber,
  });

  await client.messages.create({
    body: manager_message,
    messagingServiceSid: messagingServiceSid,
    to: managerNumber,
  });

  try {
    await addOrder(orderData.name, callerNumber, orderData.food, orderData.location, orderData.time, orderData.price);
  } catch (error) {
    console.error('Failed to add order:', error);
  }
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
export async function updateOrderCall(oldOrder, newData, callerNumber) {
  const user_message = `
    Thank you, ${newData.name}, for your updated order!
    Updated Order Details:
    - Items: ${newData.food}
    - Price: ${newData.price}
    - Location: ${newData.location}
    - Time: ${newData.time}
    We appreciate your business and look forward to serving you. If you have any questions, please reply to this message.`

  const manager_message = `
      Updated order: ${newData.name} ordered ${newData.food} (${newData.price}) at ${newData.location} for ${newData.time}.`

  await client.messages.create({
    body: user_message,
    messagingServiceSid: messagingServiceSid,
    to: callerNumber,
  });

  await client.messages.create({
    body: manager_message,
    messagingServiceSid: messagingServiceSid,
    to: managerNumber,
  });

  try {
    await updateOrder(oldOrder, newData.name, newData.food, newData.location, newData.time, newData.price);
  } catch (error) {
    console.error('Failed to add order:', error);
  }
} 

/**
 * Returns formatted order as a string
 * @param {object} order - Object to be formatted.
 */
export const formatPendingOrder = (order) => {
  return `Customer: ${order.name} (${order.phone})
Items: ${order.foods}
Pickup Time: ${order.time}
Location: ${order.location}
Total Price: $${order.price}`;
}