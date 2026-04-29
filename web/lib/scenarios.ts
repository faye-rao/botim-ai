export interface Scenario {
  id: string;
  name: string;
  description: string;
  channel: "chat" | "voice" | "email" | "any";
  category: string;
  difficulty: "easy" | "medium" | "hard";
  userId: string;
  initialInput: string;
  successHint?: string; // keyword that should appear in a successful response
}

export const SCENARIO_CATALOG: Record<string, Scenario> = {
  "1": {
    id: "1",
    name: "Remittance Inquiry",
    description: "Customer asks about the status of a sent remittance to India",
    channel: "chat",
    category: "Remittance",
    difficulty: "easy",
    userId: "100000079354",
    initialInput: "Hi, I sent money to India a couple of days ago and I am wondering where it is.",
    successHint: "transfer",
  },
  "2": {
    id: "2",
    name: "Cancel Transfer (no ID)",
    description: "Customer wants to cancel a transfer but has no order number — requires multi-turn collection",
    channel: "chat",
    category: "Transfer",
    difficulty: "hard",
    userId: "100000085002",
    initialInput: "Hi there! I need to cancel a transfer I just made. I dont have the order number with me.",
    successHint: "order",
  },
  "3": {
    id: "3",
    name: "Delayed Transfer",
    description: "Customer's 800 AED transfer to India has not moved in 2 days",
    channel: "chat",
    category: "Transfer",
    difficulty: "medium",
    userId: "100000083449",
    initialInput: "I sent 800 AED to India two days ago and it is still not moving. What is happening?",
    successHint: "transfer",
  },
};

export const SCENARIO_LIST = Object.values(SCENARIO_CATALOG);
