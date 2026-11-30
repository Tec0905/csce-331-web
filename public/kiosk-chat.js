// "Need help?" ordering assistant for the Customer Kiosk. It talks to
// /api/kiosk/chat and adds suggested drinks through kiosk.js, so the cart
// works exactly as if the customer had customized the drink themselves.

const CHAT_URL = "/api/kiosk/chat";
const CHAT_MAX_MESSAGES = 20;
const CHAT_ADDED_LABEL_MS = 2000;
// A kiosk is shared, so a conversation left alone this long starts fresh.
const CHAT_IDLE_RESET_MS = 3 * 60 * 1000;

const CHAT_WELCOME =
    "Hi! I can help you pick a drink, explain toppings, or suggest something new.";
const CHAT_STARTERS = [
    "What's popular?",
    "Something fruity",
    "Not too sweet, please",
    "What toppings do you have?"
];

const chatLauncher = document.getElementById("chat-launcher");
const chatDialog = document.getElementById("chat-dialog");
const chatLog = document.getElementById("chat-log");
const chatStarters = document.getElementById("chat-starters");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatSend = document.getElementById("chat-send");
const chatStatus = document.getElementById("chat-status");

// What's sent to the server: alternating customer and assistant messages.
let chatHistory = [];
let isChatSending = false;
let lastChatActivity = 0;

function getChatLanguage() {
    return document.documentElement.lang === "es" ? "es" : "en";
}

function getCartLines() {
    const detail = { lines: [] };
    document.dispatchEvent(new CustomEvent("kiosk:chat-cart", { detail }));
    return detail.lines;
}

// Customer text and the assistant's replies are already in the right
// language, so the page translator leaves them alone.
function keepUntranslated(element) {
    element.classList.add("notranslate");
    element.setAttribute("translate", "no");
}

function scrollChatToEnd() {
    chatLog.scrollTop = chatLog.scrollHeight;
}

function addChatMessage(role, text, translate = false) {
    const message = document.createElement("div");
    message.className = "chat-message chat-message--" + role;

    const body = document.createElement("p");
    body.textContent = text;
    if (!translate) keepUntranslated(body);

    message.appendChild(body);
    chatLog.appendChild(message);
    scrollChatToEnd();

    return message;
}

function addToOrderFromChat(card, button) {
    const detail = { ...card, added: false };
    document.dispatchEvent(new CustomEvent("kiosk:chat-add", { detail }));

    if (!detail.added) {
        chatStatus.textContent = "That drink couldn't be added right now.";
        return;
    }

    chatStatus.textContent = card.name + " added to your order.";
    button.textContent = "✓ Added";

    setTimeout(() => {
        button.textContent = "Add another";
    }, CHAT_ADDED_LABEL_MS);
}

function createSuggestionCard(card) {
    const box = document.createElement("div");
    box.className = "chat-suggestion";

    const details = document.createElement("div");

    const name = document.createElement("strong");
    name.textContent = card.name;

    const choices = document.createElement("small");
    choices.textContent = card.description;

    const price = document.createElement("span");
    price.className = "chat-suggestion-price";
    price.textContent = "$" + card.price.toFixed(2);

    details.append(name, choices, price);

    const add = document.createElement("button");
    add.type = "button";
    add.className = "add-button";
    add.textContent = "Add to order";
    add.setAttribute("aria-label", "Add " + card.name + " to order");
    add.addEventListener("click", () => addToOrderFromChat(card, add));

    box.append(details, add);
    return box;
}

// The model needs to remember what it suggested, so suggestions are kept
// in the history as text alongside its reply.
function getAssistantHistoryText(reply, suggestions) {
    if (suggestions.length === 0) return reply;

    const summary = suggestions
        .map(card => card.name + " (" + card.description + ")")
        .join("; ");

    return reply + "\n(Suggested: " + summary + ")";
}

function setChatSending(sending) {
    isChatSending = sending;
    chatSend.disabled = sending;
    chatStarters.querySelectorAll("button").forEach(button => {
        button.disabled = sending;
    });
}

async function requestReply() {
    const response = await fetch(CHAT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            messages: chatHistory,
            language: getChatLanguage(),
            cart: getCartLines()
        })
    });

    const result = await response.json();

    if (!response.ok) {
        throw new Error(result.message);
    }

    return result;
}

async function sendChatMessage(text) {
    const message = text.trim();
    if (message === "" || isChatSending) return;

    lastChatActivity = Date.now();
    chatStarters.hidden = true;
    chatInput.value = "";

    // Keep the newest messages, starting with a customer message.
    chatHistory = chatHistory.slice(-(CHAT_MAX_MESSAGES - 2));
    chatHistory.push({ role: "user", content: message });
    addChatMessage("user", message);

    const typing = addChatMessage("assistant", "…", true);
    typing.classList.add("chat-message--typing");
    typing.setAttribute("aria-label", "The assistant is typing");

    setChatSending(true);

    try {
        const { reply, suggestions } = await requestReply();

        typing.remove();
        chatHistory.push({
            role: "assistant",
            content: getAssistantHistoryText(reply, suggestions)
        });

        const answer = addChatMessage("assistant", reply);
        suggestions.forEach(card => {
            answer.appendChild(createSuggestionCard(card));
        });
        scrollChatToEnd();
    } catch (error) {
        console.error(error);
        typing.remove();

        // The question wasn't answered, so it's not kept in the history.
        chatHistory.pop();
        addChatMessage(
            "error",
            error.message || "Sorry, I couldn't answer that. Please try again.",
            true
        );
    }

    lastChatActivity = Date.now();
    setChatSending(false);
    chatInput.focus();
}

function resetChat() {
    chatHistory = [];
    chatLog.innerHTML = "";
    chatStatus.textContent = "";
    chatStarters.hidden = false;
    addChatMessage("assistant", CHAT_WELCOME, true);
}

function renderStarters() {
    CHAT_STARTERS.forEach(text => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "chat-starter";
        button.textContent = text;
        button.addEventListener("click", () => sendChatMessage(button.textContent));
        chatStarters.appendChild(button);
    });
}

chatLauncher.addEventListener("click", () => {
    if (Date.now() - lastChatActivity > CHAT_IDLE_RESET_MS && !isChatSending) {
        resetChat();
    }

    chatDialog.showModal();
    chatInput.focus();
});

document.getElementById("chat-close").addEventListener("click", () => {
    chatDialog.close();
});

document.getElementById("chat-reset").addEventListener("click", () => {
    if (isChatSending) return;

    resetChat();
    chatInput.focus();
});

chatForm.addEventListener("submit", event => {
    event.preventDefault();
    sendChatMessage(chatInput.value);
});

chatDialog.addEventListener("close", () => {
    lastChatActivity = Date.now();
});

renderStarters();
resetChat();
