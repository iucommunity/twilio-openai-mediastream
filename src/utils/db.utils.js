/**
 * Returns formatted order as a string
 * @param {object} order - Object to be formatted.
 */
export const formatPendingOrder = (order) => {
  return `Previous Order Dtails: (Name: ${order.name} Phone: ${order.phone}) ordered ${order.foods} at ${moment(order.updated_at).utc().format("hh:mm A")} to be ready for pick up at ${order.time}, location: ${order.location}, total: ${order.price}`;
}