import moment from "moment-timezone";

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