'use strict';

// The menu categories come from the menu_category enum in the database, so a
// category added there (Seasonal, Food, ...) shows up everywhere on its own.
// If an all-lowercase value has a differently-capitalized twin (for example
// "seasonal" next to "Seasonal"), the lowercase one is hidden from the lists.
async function getCategories(db) {
    const result = await db.query(
        `SELECT unnest(enum_range(NULL::menu_category))::text AS category`
    );

    const all = result.rows.map(row => row.category);

    return all.filter(value => {
        const isLowercase = value === value.toLowerCase();
        const hasTwin = all.some(other => {
            return other !== value && other.toLowerCase() === value.toLowerCase();
        });

        return !(isLowercase && hasTwin);
    });
}

// A drink saved under the hidden twin ("seasonal") is shown under the visible
// one ("Seasonal"), so it lands in the same tab instead of a duplicate one.
function displayCategory(value, categories) {
    if (categories.includes(value)) return value;

    return categories.find(category => {
        return category.toLowerCase() === String(value).toLowerCase();
    }) || value;
}

module.exports = { getCategories, displayCategory };
