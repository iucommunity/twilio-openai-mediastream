//Didn't Implement Yet

export const checkAvailability = async (date, time, partySize) => {
  const response = await fetch('https://api.opentable.com/v3/availability', {

  })
  return null;
}

export const findRestaurantId = async (restaurantName, city) => {
  try {
    const url = `https://opentable.herokuapp.com/api/restaurants?name=${encodeURIComponent(restaurantName)}&city=${encodeURIComponent(city)}`;
    const response = await fetch(url);
    
    if (!response.ok) {
      throw new Error(`API request failed: ${response.status}`);
    }

    const data = await response.json();
    return data.restaurants[0]?.id;
  } catch (error) {
    console.error("Error fetching restaurant ID:", error);
    return null;
  }
}