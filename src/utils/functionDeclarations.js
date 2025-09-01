export const functionTools = [
    {
        type: 'function',
        name: "end_call",
        description: "End the current phone call when the user wants to hang up or the conversation is complete",
        parameters: {
            type: "object",
            properties: {
                reason: {
                    type: "string",
                    description: "The reason for ending the call"
                }
            },
            required: ["reason"]
        }
    },
    {
        type: 'function',
        name: "location_sms",
        description: "Send SMS if the user asks about specific locations of the restaurant.",
        parameters: {
            type: "object",
            properties: {
                content: {
                    type: "string",
                    description: "Detailed Information about restaurant location"
                }
            },
            required: ["content"]
        }
    },
    {
        type: 'function',
        name: "transfer_call",
        description: "Transfer the call to the manager if the user wants to speak with human, not AI assistant.",
        parameters: {
            type: "object",
            properties: {
            },
        }
    },
    {
        type: 'function',
        name: "handle_finish",
        description: "After the the conversation finishes by getting all relevant information for an order, end the call and send SMS messages for both user and manager.",
        parameters: {
            type: "object",
            properties: {
                name: {
                    type: "string",
                    description: "User name who is ordered in the call."
                },
                food: {
                    type: "string",
                    description: "Foods which the user ordered in the call."
                },
                price: {
                    type: "string",
                    description: "Total price of ordered foods without tax."
                },
                location: {
                    type: "string",
                    description: "Location which the user preferred in the call. (Hendersonville or Hermitage)"
                },
                time: {
                    type: "string",
                    description: "Time which the user wanted to have the meal."
                },
            },
            required: ["name", "food", "price", "location", "time"]
        }
    },
    {  
        type: 'function',
        name: "delete_order",
        description: "If the user wants to delete or cancel previous pending order, delete previous pending order from supabase.",
        parameters: {
            type: "object",
            properties: {
            }
        }
    },
    {
        type: 'function',
        name: "update_order",
        description: "After the the conversation finishes by getting all relevant information for an order, end the call and send SMS messages for both user and manager.",
        parameters: {
            type: "object",
            properties: {
                name: {
                    type: "string",
                    description: "User name who is ordered in the call."
                },
                food: {
                    type: "string",
                    description: "Foods which the user ordered in the call."
                },
                price: {
                    type: "string",
                    description: "Total price of ordered foods without tax."
                },
                location: {
                    type: "string",
                    description: "Location which the user preferred in the call. (Hendersonville or Hermitage)"
                },
                time: {
                    type: "string",
                    description: "Time which the user wanted to have the meal."
                },
            },
            required: ["name", "food", "price", "location", "time"]
        }
    }
];