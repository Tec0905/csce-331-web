const MENU_URL = "/api/kiosk/menu";
const ORDERS_URL = "/api/kiosk/orders";
const POPULAR_CATEGORY = "Popular";
const NOTICE_DURATION_MS = 5000;
const ORDER_PLACED_NOTICE_MS = 15000;

// Where the cup illustration draws toppings and ice cubes.
const TOPPING_POSITIONS = [
    [42, 142], [54, 142], [66, 142], [78, 142],
    [36, 131], [48, 131], [60, 131], [72, 131], [84, 131]
];
const ICE_POSITIONS = [
    [38, 68], [66, 66], [52, 84], [74, 88]
];

// Everything the server sends about the menu, set by loadMenu().
let shop = null;

let activeCategory = POPULAR_CATEGORY;
let searchQuery = "";
let paymentMethod = "card";
const order = new Map();

// The drink and choices currently open in the customizer.
let customizingItem = null;
let customization = null;
let editingKey = null;
let waterItem = null;

let isPlacingOrder = false;

const layout = document.getElementById("layout");
const categoriesElement = document.getElementById("categories");
const menuGrid = document.getElementById("menu-grid");
const orderItems = document.getElementById("order-items");
const checkout = document.getElementById("checkout");
const notice = document.getElementById("notice");
const customizer = document.getElementById("customizer");
const customizerCup = document.getElementById("customizer-cup");
const customizerOptions = document.getElementById("customizer-options");
const customizerSubmit = document.getElementById("customizer-submit");

let noticeTimeout;

// Keeps the order if the page reloads, such as when the language is switched.
const SAVED_ORDER_KEY = "kioskOrder";

function saveOrder() {
    try {
        const lines = [...order.values()].map(({ item, choices, quantity }) => ({
            itemId: item.id,
            choices,
            quantity
        }));

        sessionStorage.setItem(SAVED_ORDER_KEY, JSON.stringify(lines));
    } catch (error) {
        console.error(error);
    }
}

// Only drinks and choices that still exist on the menu are brought back.
function restoreOrder() {
    try {
        const lines = JSON.parse(
            sessionStorage.getItem(SAVED_ORDER_KEY) || "[]"
        );

        lines.forEach(({ itemId, choices, quantity }) => {
            const item = waterItem?.id === itemId
                ? waterItem : shop.items.find(option => option.id === itemId);
            if (item && (item.isWater || isFoodItem(item))) choices = getQuickAddChoices(item);

            const valid = item &&
                choices &&
                Array.isArray(choices.toppings) &&
                findOption(shop.sizes, choices.size) &&
                findOption(getSugarOptions(), choices.sugar) &&
                findOption(shop.iceLevels, choices.ice) &&
                choices.toppings.every(id => findOption(shop.toppings, id)) &&
                Number.isInteger(quantity) &&
                quantity > 0;

            if (!valid) return;

            choices.temp = choices.temp === "Hot" ? "Hot" : "Cold";
            enforceDrinkChoices(item, choices);
            choices.removed = Array.isArray(choices.removed)
                ? choices.removed.filter(id => item.includedToppingIds.includes(id))
                : [];

            const key = getOrderKey(item, choices);
            order.set(key, {
                item,
                choices,
                unitPrice: getUnitPrice(item, choices),
                quantity: quantity + (order.get(key)?.quantity || 0)
            });
        });
    } catch (error) {
        console.error(error);
    }
}

function money(amount) {
    return "$" + amount.toFixed(2);
}

function findOption(options, id) {
    return options.find(option => option.id === id);
}

function isFoodItem(item) {
    const category = String(item?.category || "").trim().toLowerCase();
    const type = String(item?.type || item?.itemType || "").trim().toLowerCase();
    return type === "food" || /food|snack|dessert/.test(category);
}

function getMenuImageUrl(item) {
    return item.image || item.imageUrl || item.image_url || item.img || "";
}

function describeRecipe(item) {
    return item.ingredients.join(", ");
}

// "toppings" holds only the extras; included toppings come with the drink,
// and "removed" lists the included ones the customer left out (no pearls).
function getDefaultCustomization() {
    return { ...shop.defaultChoices, temp: "Cold", toppings: [], removed: [] };
}

function getQuickAddChoices(item) {
    return { ...getDefaultCustomization(), ...item.choices };
}

function enforceDrinkChoices(item, choices) {
    if (item.blended) {
        choices.temp = "Cold";
        choices.ice = "regular";
    } else if (choices.temp === "Hot") {
        choices.ice = "none";
    }
}

// "Extra" sugar is added on the kiosk after the server's own levels.
function getSugarOptions() {
    return shop.sugarLevels.some(level => level.id === "Extra")
        ? shop.sugarLevels
        : [...shop.sugarLevels, { id: "Extra", label: "Extra" }];
}

function getNoIceId() {
    const level = shop.iceLevels.find(option => /^no/i.test(option.label));
    return level ? level.id : null;
}

function getUnitPrice(item, choices) {
    const toppingTotal = choices.toppings.reduce((sum, id) => {
        return sum + findOption(shop.toppings, id).price;
    }, 0);

    return item.price +
        findOption(shop.sizes, choices.size).upcharge +
        toppingTotal;
}

function describeCustomization(choices, item = null) {
    if (item?.isWater) return "Free · No customization";
    if (item && isFoodItem(item)) return "";

    const toppingNames = choices.toppings.map(id => {
        return "+ " + findOption(shop.toppings, id).name;
    });

    const removedNames = (choices.removed || []).map(id => {
        const topping = findOption(shop.toppings, id);
        return "No " + (topping ? topping.name : "topping");
    });

    return [
        choices.temp,
        findOption(shop.sizes, choices.size).label,
        findOption(getSugarOptions(), choices.sugar).label + " sugar",
        ...(choices.temp === "Cold"
            ? [findOption(shop.iceLevels, choices.ice).label] : []),
        ...toppingNames,
        ...removedNames
    ].join(" · ");
}

// Identical drinks share an order line, so the key covers every choice.
function getOrderKey(item, choices) {
    return [
        item.id,
        choices.temp,
        choices.size,
        choices.sugar,
        choices.ice,
        [...choices.toppings].sort().join("+"),
        [...(choices.removed || [])].sort().join("+")
    ].join("|");
}

function createCupSvg(item, choices) {
    const kept = item.includedToppingIds
        .filter(id => !(choices.removed || []).includes(id));
    const colors = [...kept, ...choices.toppings]
        .map(id => getToppingColor(findOption(shop.toppings, id)));

    const toppings = colors.length === 0 ? "" : TOPPING_POSITIONS
        .map(([x, y], index) => {
            const color = colors[index % colors.length];
            return `<circle class="cup-topping" cx="${x}" cy="${y}" r="5.5" fill="${color}"/>`;
        })
        .join("");

    const cubes = ICE_POSITIONS
        .slice(0, choices.temp === "Hot" ? 0 : ICE_CUBE_COUNTS[choices.ice])
        .map(([x, y]) => {
            return `<rect class="cup-ice" x="${x}" y="${y}" width="14" height="14" rx="3"/>`;
        })
        .join("");

    return `
        <svg viewBox="0 0 120 160" focusable="false">
            <line class="cup-straw" x1="66" y1="50" x2="80" y2="5"/>
            <path class="cup-lid" d="M24 44 Q60 4 96 44 Z"/>
            <polygon points="25,56 95,56 88,152 32,152" fill="${getDrinkColor(item)}"/>
            ${cubes}
            ${toppings}
            <polygon class="cup-outline" points="24,44 96,44 88,152 32,152"/>
            <line class="cup-rim" x1="20" y1="44" x2="100" y2="44"/>
        </svg>
    `;
}

function getCategories() {
    // Every category from the database, even ones with no drinks yet, then any
    // category a drink uses that the list somehow lacks.
    const categories = [
        ...(shop.categories || []),
        ...shop.items.map(item => item.category)
    ];

    return [POPULAR_CATEGORY, ...new Set(categories)];
}

function renderCategories() {
    categoriesElement.innerHTML = "";

    getCategories().forEach(category => {
        const button = document.createElement("button");
        button.type = "button";
        button.className =
            "category" + (!searchQuery && activeCategory === category ? " active" : "");
        button.textContent = category;
        button.setAttribute(
            "aria-pressed",
            String(activeCategory === category)
        );

        button.addEventListener("click", () => {
            activeCategory = category;
            searchQuery = "";
            document.getElementById("menu-search").value = "";
            renderCategories();
            renderMenu();
        });

        categoriesElement.appendChild(button);
    });
}

function renderMenu() {
    const query = searchQuery.trim().toLowerCase();
    const items = query
        ? shop.items.filter(item => item.name.toLowerCase().includes(query))
        : activeCategory === POPULAR_CATEGORY
            ? shop.items.filter(item => item.popular)
            : shop.items.filter(item => item.category === activeCategory);
    if (waterItem && (query ? "water".includes(query) : activeCategory === POPULAR_CATEGORY)) {
        items.push(waterItem);
    }

    document.getElementById("menu-title").textContent = query
        ? "Search results"
        : activeCategory === POPULAR_CATEGORY
            ? "Popular Drinks"
            : activeCategory;

    menuGrid.innerHTML = "";

    if (items.length === 0) {
        const empty = document.createElement("div");
        empty.className = "menu-message";
        empty.textContent = query
            ? 'No drinks match "' + searchQuery.trim() + '".'
            : "No drinks in this category.";
        menuGrid.appendChild(empty);
        return;
    }

    items.forEach(item => {
        const card = document.createElement("article");
        card.className = "item-card";

        const image = document.createElement("div");
        image.className = "item-image";

        if (isFoodItem(item)) {
            image.style.display = "grid";
            image.style.placeItems = "center";
            image.style.overflow = "hidden";
            image.style.fontSize = "4rem";
            const imageUrl = getMenuImageUrl(item);
            if (imageUrl) {
                const foodImage = document.createElement("img");
                foodImage.className = "food-item-image";
                foodImage.src = imageUrl;
                foodImage.alt = item.name;
                foodImage.loading = "lazy";
                foodImage.style.width = "100%";
                foodImage.style.height = "100%";
                foodImage.style.objectFit = "cover";
                foodImage.addEventListener("error", () => {
                    foodImage.replaceWith(document.createTextNode("🧇"));
                });
                image.appendChild(foodImage);
            } else {
                image.classList.add("food-image-placeholder");
                image.textContent = "🧇";
                image.setAttribute("aria-label", item.name);
            }
        } else {
            image.innerHTML = createCupSvg(item, getDefaultCustomization());
            image.setAttribute("aria-hidden", "true");
        }

        const name = document.createElement("h3");
        name.textContent = item.name;

        const description = document.createElement("p");
        description.textContent = describeRecipe(item);

        const bottom = document.createElement("div");
        bottom.className = "item-bottom";

        const price = document.createElement("span");
        price.className = "price";
        price.textContent = money(item.price);

        const customizeButton = document.createElement("button");
        customizeButton.type = "button";
        customizeButton.className = "add-button";
        const quickAdd = isFoodItem(item) || item.isWater;
        customizeButton.textContent = quickAdd ? "Add to order" : "Customize";
        customizeButton.setAttribute(
            "aria-label",
            (quickAdd ? "Add " : "Customize ") + item.name
        );

        customizeButton.addEventListener("click", () => {
            openCustomizer(item);
        });

        bottom.append(price, customizeButton);
        card.append(image, name, description, bottom);
        menuGrid.appendChild(card);
    });
}

// Shows a loading or error message where the drinks would be.
function renderMenuMessage(message, showRetry) {
    menuGrid.innerHTML = "";

    const box = document.createElement("div");
    box.className = "menu-message";
    box.textContent = message;

    if (showRetry) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "add-button";
        retry.textContent = "Try again";
        retry.addEventListener("click", loadMenu);
        box.appendChild(retry);
    }

    menuGrid.appendChild(box);
}

// Builds one group of radio buttons or checkboxes for the customizer.
function createChoiceGroup({
    legend, type, name, options, isChecked, isDisabled, onChange
}) {
    const group = document.createElement("fieldset");
    group.className = "choice-group";

    const title = document.createElement("legend");
    title.textContent = legend;
    group.appendChild(title);

    options.forEach(option => {
        const label = document.createElement("label");
        label.className = "choice";

        const input = document.createElement("input");
        input.type = type;
        input.name = name;
        input.value = option.id;
        input.checked = isChecked(option);
        input.disabled = isDisabled ? isDisabled(option) : false;
        input.addEventListener("change", () => {
            onChange(option, input.checked);
            updateCustomizerSummary();
        });

        const text = document.createElement("span");
        text.className = "choice-text";
        text.textContent = option.label;

        if (option.detail) {
            const detail = document.createElement("small");
            detail.textContent = option.detail;
            text.appendChild(detail);
        }

        label.append(input, text);
        group.appendChild(label);
    });

    return group;
}

function getSizeOptions() {
    return shop.sizes.map(size => ({
        ...size,
        detail: size.upcharge > 0
            ? size.detail + " · +" + money(size.upcharge)
            : size.detail
    }));
}

function getToppingOptions(item) {
    return shop.toppings.map(topping => ({
        ...topping,
        label: topping.name,
        detail: item.includedToppingIds.includes(topping.id)
            ? "Included · untick for none"
            : "+" + money(topping.price)
    }));
}

function toggleIncludedTopping(topping, selected) {
    customization.removed = customization.removed
        .filter(id => id !== topping.id);

    if (!selected) {
        customization.removed.push(topping.id);
    }
}

function toggleTopping(topping, selected) {
    customization.toppings = customization.toppings
        .filter(id => id !== topping.id);

    if (selected) {
        customization.toppings.push(topping.id);
    }
}

function renderCustomizerOptions(item) {
    customizerOptions.innerHTML = "";

    customizerOptions.append(
        ...(item.blended ? [] : [createChoiceGroup({
            legend: "Temperature",
            type: "radio",
            name: "temp",
            options: [{ id: "Hot", label: "Hot" }, { id: "Cold", label: "Cold" }],
            isChecked: option => option.id === customization.temp,
            onChange: option => {
                customization.temp = option.id;
                customization.ice = option.id === "Hot"
                    ? (getNoIceId() || customization.ice)
                    : shop.defaultChoices.ice;
                renderCustomizerOptions(item);
                customizerOptions
                    .querySelector('input[name="temp"]:checked').focus();
            }
        })]),
        createChoiceGroup({
            legend: "Size",
            type: "radio",
            name: "size",
            options: getSizeOptions(),
            isChecked: size => size.id === customization.size,
            onChange: size => {
                customization.size = size.id;
            }
        }),
        createChoiceGroup({
            legend: "Sugar level",
            type: "radio",
            name: "sugar",
            options: getSugarOptions(),
            isChecked: level => level.id === customization.sugar,
            onChange: level => {
                customization.sugar = level.id;
            }
        }),
        ...(customization.temp === "Cold" && !item.blended ? [createChoiceGroup({
            legend: "Ice level",
            type: "radio",
            name: "ice",
            options: shop.iceLevels,
            isChecked: level => level.id === customization.ice,
            onChange: level => {
                customization.ice = level.id;
            }
        })] : []),
        createChoiceGroup({
            legend: "Add toppings",
            type: "checkbox",
            name: "toppings",
            options: getToppingOptions(item),
            isChecked: topping => {
                return item.includedToppingIds.includes(topping.id)
                    ? !customization.removed.includes(topping.id)
                    : customization.toppings.includes(topping.id);
            },
            onChange: (topping, selected) => {
                if (item.includedToppingIds.includes(topping.id)) {
                    toggleIncludedTopping(topping, selected);
                } else {
                    toggleTopping(topping, selected);
                }
            }
        })
    );
}

function updateCustomizerSummary() {
    customizerCup.innerHTML = createCupSvg(customizingItem, customization);
    customizerSubmit.textContent =
        (editingKey === null ? "Add to order · " : "Save changes · ") +
        money(getUnitPrice(customizingItem, customization));
}

function openCustomizer(item, key = null) {
    if (isFoodItem(item) || item.isWater) {
        addToOrder(item, getQuickAddChoices(item));
        return;
    }

    customizingItem = item;
    editingKey = key;
    const existing = order.get(key)?.choices;
    customization = existing
        ? { ...existing, toppings: [...existing.toppings], removed: [...existing.removed] }
        : getDefaultCustomization();
    enforceDrinkChoices(item, customization);

    document.getElementById("customizer-title").textContent = item.name;
    document.getElementById("customizer-description").textContent =
        describeRecipe(item);

    renderCustomizerOptions(item);
    updateCustomizerSummary();
    customizer.showModal();
}

function addToOrder(item, choices, previousKey = null) {
    choices = item.isWater || isFoodItem(item)
        ? getQuickAddChoices(item)
        : { temp: "Cold", removed: [], ...choices };
    enforceDrinkChoices(item, choices);
    const previous = order.get(previousKey);
    if (previousKey !== null && !previous) return;
    const key = getOrderKey(item, choices);
    if (previousKey !== null && previousKey !== key) order.delete(previousKey);
    const current = order.get(key);

    order.set(key, {
        item,
        choices,
        unitPrice: getUnitPrice(item, choices),
        quantity: (previous?.quantity || 1) +
            (previousKey !== key ? current?.quantity || 0 : 0)
    });

    renderOrder();
    showNotice(item.name + (previous ? " updated in your order" : " added to your order"));
}

function changeQuantity(key, change) {
    const entry = order.get(key);
    if (!entry) return;

    entry.quantity += change;

    if (entry.quantity <= 0) {
        order.delete(key);
    } else {
        order.set(key, entry);
    }

    renderOrder();
}

function calculateTotals() {
    let subtotal = 0;
    let count = 0;

    order.forEach(({ unitPrice, quantity }) => {
        subtotal += unitPrice * quantity;
        count += quantity;
    });

    // Round to cents the same way the server does, so the totals always match.
    // A slot machine coupon comes off before tax, same as on the server.
    const subtotalCents = Math.round(subtotal * 100);
    const discountCents = SlotMachine.discountCents(subtotalCents);
    const taxCents = Math.round((subtotalCents - discountCents) * shop.taxRate);

    return {
        subtotal: subtotalCents / 100,
        discount: discountCents / 100,
        tax: taxCents / 100,
        total: (subtotalCents - discountCents + taxCents) / 100,
        count
    };
}

function renderOrder() {
    orderItems.innerHTML = "";

    if (order.size === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-order";
        empty.innerHTML =
            '<div class="icon" aria-hidden="true">🍽️</div>' +
            '<strong>Your order is empty</strong>' +
            '<div>Add something delicious!</div>';
        orderItems.appendChild(empty);
    } else {
        order.forEach(({ item, choices, unitPrice, quantity }, key) => {
            const row = document.createElement("div");
            row.className = "order-row";

            const details = document.createElement("div");

            const name = document.createElement("div");
            name.className = "order-item-name";
            name.textContent = item.name;

            const choiceText = describeCustomization(choices, item);

            const choiceSummary = document.createElement("div");
            choiceSummary.className = "order-item-choices";
            choiceSummary.textContent = choiceText;

            const itemPrice = document.createElement("div");
            itemPrice.className = "order-item-price";
            itemPrice.textContent = money(unitPrice) + " each";

            const controls = document.createElement("div");
            controls.className = "quantity-controls";

            const minus = document.createElement("button");
            minus.type = "button";
            minus.textContent = "−";
            minus.setAttribute(
                "aria-label", "Remove one " + item.name + ", " + choiceText
            );
            minus.addEventListener("click", () => {
                changeQuantity(key, -1);
            });

            const quantityLabel = document.createElement("span");
            quantityLabel.className = "quantity";
            quantityLabel.textContent = quantity;

            const plus = document.createElement("button");
            plus.type = "button";
            plus.textContent = "+";
            plus.setAttribute(
                "aria-label", "Add one " + item.name + ", " + choiceText
            );
            plus.addEventListener("click", () => {
                changeQuantity(key, 1);
            });

            controls.append(minus, quantityLabel, plus);
            if (!isFoodItem(item) && !item.isWater) {
                const edit = document.createElement("button");
                edit.type = "button";
                edit.textContent = "Edit";
                edit.setAttribute("aria-label", "Edit " + item.name + ", " + choiceText);
                edit.addEventListener("click", () => openCustomizer(item, key));
                controls.append(edit);
            }
            details.append(name, choiceSummary, itemPrice, controls);

            const lineTotal = document.createElement("div");
            lineTotal.className = "line-total";
            lineTotal.textContent = money(unitPrice * quantity);

            row.append(details, lineTotal);
            orderItems.appendChild(row);
        });
    }

    const totals = calculateTotals();

    document.getElementById("item-count").textContent =
        totals.count + (totals.count === 1 ? " item" : " items");

    document.getElementById("subtotal").textContent =
        money(totals.subtotal);

    document.getElementById("discount-line").hidden = totals.discount === 0;
    document.getElementById("discount").textContent =
        "−" + money(totals.discount);
    document.getElementById("tax").textContent = money(totals.tax);
    document.getElementById("total").textContent = money(totals.total);

    checkout.textContent = isPlacingOrder
        ? "Placing your order…"
        : "Checkout · " + money(totals.total);
    checkout.disabled = totals.count === 0 || isPlacingOrder;
    saveOrder();
    SlotMachine.update(totals.count);
}

function showNotice(message, duration = NOTICE_DURATION_MS) {
    clearTimeout(noticeTimeout);
    notice.textContent = message;
    notice.hidden = false;

    noticeTimeout = setTimeout(() => {
        notice.hidden = true;
    }, duration);
}

function getOrderRequest() {
    const items = [...order.values()].map(({ item, choices, quantity }) => ({
        menuItemId: item.id,
        quantity,
        size: choices.size,
        sugar: choices.sugar,
        ice: choices.ice,
        temperature: choices.temp.toLowerCase(),
        toppingIds: choices.toppings,
        removedToppingIds: choices.removed || []
    }));

    return { items, paymentMethod, couponCode: SlotMachine.getCouponCode() };
}

async function submitOrder() {
    const response = await fetch(ORDERS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(getOrderRequest())
    });

    const result = await response.json();

    if (!response.ok) {
        const error = new Error(result.message);
        error.couponInvalid = result.couponInvalid === true;
        throw error;
    }

    return result;
}

// The order is locked while it saves, so what's on screen is what gets placed.
function setPlacingOrder(placing) {
    isPlacingOrder = placing;
    layout.inert = placing;
    renderOrder();
}

async function loadMenu() {
    renderMenuMessage("Loading the menu…", false);

    try {
        const response = await fetch(MENU_URL);

        if (!response.ok) {
            throw new Error("Menu request failed: " + response.status);
        }

        shop = await response.json();
        waterItem = shop.water
            ? { ...shop.water, isWater: true, ingredients: [], includedToppingIds: [] }
            : null;
    } catch (error) {
        console.error(error);
        renderMenuMessage("We couldn't load the menu right now.", true);
        return;
    }

    restoreOrder();

    document.getElementById("tax-label").textContent =
        "Tax (" + (shop.taxRate * 100).toFixed(2) + "%)";

    renderCategories();
    renderMenu();
    renderOrder();
    document.dispatchEvent(new CustomEvent('kiosk:menu-ready', {
        detail: { items: shop.items }
    }));
}

document.getElementById("customizer-form").addEventListener("submit", event => {
    event.preventDefault();

    addToOrder(customizingItem, customization, editingKey);
    customizer.close();
});

document.getElementById("customizer-cancel").addEventListener("click", () => {
    customizer.close();
});

document.getElementById("clear-order").addEventListener("click", () => {
    if (order.size === 0) return;

    order.clear();
    renderOrder();
    showNotice("Order cleared");
});

document.getElementById("menu-search").addEventListener("input", event => {
    if (!shop) return;
    searchQuery = event.target.value;
    renderCategories();
    renderMenu();
});

function setPayment(method) {
    paymentMethod = method;
    document.getElementById("pay-card").setAttribute("aria-pressed", String(method === "card"));
    document.getElementById("pay-cash").setAttribute("aria-pressed", String(method === "cash"));
}
document.getElementById("pay-card").addEventListener("click", () => setPayment("card"));
document.getElementById("pay-cash").addEventListener("click", () => setPayment("cash"));

checkout.addEventListener("click", async () => {
    if (order.size === 0 || isPlacingOrder) return;

    setPlacingOrder(true);

    try {
        const result = await submitOrder();
        const saved = Number(result.discount) > 0
            ? " You saved $" + result.discount + "!"
            : "";

        order.clear();
        SlotMachine.finishOrder();
        showNotice(
            "Order #" + result.orderId + " placed. Total: $" + result.total + "." + saved +
                (paymentMethod === "cash" ? " Please pay cash at the counter." : ""),
            ORDER_PLACED_NOTICE_MS
        );
    } catch (error) {
        console.error(error);

        // The coupon can't be used, so it's removed and the order stays.
        if (error.couponInvalid) {
            SlotMachine.dropCoupon();
            showNotice(error.message + " It was removed. Please check out again.",
                ORDER_PLACED_NOTICE_MS);
        } else {
            showNotice("We couldn't place your order. Please try again.");
        }
    }

    setPlacingOrder(false);
});

// Winning, losing, or expiring a coupon changes the totals.
SlotMachine.onChange(() => {
    if (shop) renderOrder();
});

// The optional weather feature can open the normal drink customizer without
// changing the existing checkout/cart handling.
document.addEventListener('kiosk:weather-customize', event => {
    if (!shop || isPlacingOrder) return;
    const item = shop.items.find(option => option.id === event.detail?.itemId);
    if (item) openCustomizer(item);
});

// The chat assistant adds a suggested drink through the normal cart.
// It sets detail.added so the chat can tell the customer whether it worked.
document.addEventListener("kiosk:chat-add", event => {
    const detail = event.detail;
    if (!shop || isPlacingOrder || !detail) return;

    const item = shop.items.find(option => option.id === detail.menuItemId);
    const validChoices = item &&
        findOption(shop.sizes, detail.size) &&
        findOption(shop.sugarLevels, detail.sugar) &&
        findOption(shop.iceLevels, detail.ice);
    if (!validChoices) return;

    const toppings = detail.toppingIds.filter(id => {
        return findOption(shop.toppings, id) && !item.includedToppingIds.includes(id);
    });

    addToOrder(item, {
        size: detail.size,
        sugar: detail.sugar,
        ice: detail.ice,
        toppings
    });
    detail.added = true;
});

// The chat assistant reads the cart so it can suggest drinks that go with it.
document.addEventListener("kiosk:chat-cart", event => {
    order.forEach(({ item, choices, quantity }) => {
        event.detail.lines.push(
            quantity + " × " + item.name + " (" + describeCustomization(choices, item) + ")"
        );
    });
});

loadMenu();
